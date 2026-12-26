import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUILTIN_REVOKED_UPDATED_AT } from '../src/data/revoked-builtin';
import {
  REVOKED_STATE_KEY,
  REVOKED_URLS,
  _resetRevokedForTests,
  _setRevokedHttpForTests,
  builtinRevokedHit,
  checkRevoked,
  clearRevoked,
  clearRevokedByServer,
  codeHash,
  markRevoked,
  markRevokedChecked,
  parseRevoked,
  refreshRevoked,
  revokedCode,
  revokedCheckedAt,
  revokedHit,
  revokedLastFailure,
  revokedOrder,
  revokedSeenAt,
  revokedSignText,
  revokedSource,
  setRevokedBackend,
  verifyRevoked,
} from '../src/data/revoked';

/* ============================================================
 * 停用名单（tests/revoked.test.ts）
 *
 * 这一份盯四件事：
 *   1. 名单是公开文件，**只认码号 / 摘要**，不认码原文；
 *   2. 必须验签——假名单、改过的名单、旧名单一律当「没拉到」；
 *   3. 拉不到 = 放行（unknown），不能被网络故障误伤；
 *   4. 命中之后本地要记住，断网重启也贴不回来；解封要能自动恢复。
 * 真实通道走真机，网络函数全部注入。
 * ============================================================ */

const here = dirname(fileURLToPath(import.meta.url));
const keyPath = join(here, '..', 'scripts', 'keys', 'private.pem');
const hasKey = existsSync(keyPath);
const keyPem = hasKey ? readFileSync(keyPath, 'utf8') : '';

const embeds = readFileSync(join(here, '..', 'src', 'data', 'license.ts'), 'utf8');
const PUB = /PUBKEY_SPKI_B64 =\s*'([^']+)'/;

const b64url = (buf: Buffer | Uint8Array): string =>
  Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function derToP1363(der: Buffer): Buffer {
  let at = 2;
  const readInt = (): Buffer => {
    const len = der[at + 1];
    const val = der.subarray(at + 2, at + 2 + len);
    at += 2 + len;
    const out = Buffer.alloc(32);
    let start = 0;
    while (start < val.length && val[start] === 0) start += 1;
    val.copy(out, 32 - (val.length - start), start);
    return out;
  };
  return Buffer.concat([readInt(), readInt()]);
}

/** 按生产端同样的格式签一份名单 */
function signed(
  ids: string[],
  hashes: string[] = [],
  updatedAt = 1_800_000_000_000,
  key = keyPem,
): string {
  const text = [
    'bzr-revoked',
    '1',
    String(updatedAt),
    ids.map((x) => x.trim().toUpperCase()).sort().join(','),
    hashes.map((x) => x.trim().toLowerCase()).sort().join(','),
  ].join('\n');
  const signer = createSign('sha256');
  signer.update(Buffer.from(text, 'utf8'));
  const sig = derToP1363(signer.sign({ key, dsaEncoding: 'der' }));
  return JSON.stringify({ v: 1, updatedAt, ids, hashes, sig: b64url(sig) });
}

/** 签一枚真码（复用发行方私钥） */
function issue(payload: object): string {
  const bytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const signer = createSign('sha256');
  signer.update(bytes);
  const sig = derToP1363(signer.sign({ key: keyPem, dsaEncoding: 'der' }));
  return `BZR2.${b64url(bytes)}.${b64url(sig)}`;
}

class MemoryStorage {
  private m = new Map<string, string>();
  getItem(k: string): string | null {
    return this.m.has(k) ? this.m.get(k)! : null;
  }
  setItem(k: string, v: string): void {
    this.m.set(k, String(v));
  }
  removeItem(k: string): void {
    this.m.delete(k);
  }
  clear(): void {
    this.m.clear();
  }
  key(i: number): string | null {
    return [...this.m.keys()][i] ?? null;
  }
  get length(): number {
    return this.m.size;
  }
}

const g = globalThis as unknown as Record<string, unknown>;
let storage: MemoryStorage;

beforeAll(() => {
  storage = new MemoryStorage();
  g.window = globalThis;
  g.localStorage = storage;
});

afterAll(() => {
  delete g.localStorage;
});

type HttpResult = string | { error: 'offline' | 'source' } | null;

function setHttp(fn: (url: string) => HttpResult | Promise<HttpResult>): void {
  _setRevokedHttpForTests(async (url) => await fn(url));
}

beforeEach(() => {
  storage.clear();
  _resetRevokedForTests();
});

/* ------------------------------------------------------------
 * 三源（2026-11-29）：GitHub → 反代 → 码云，顺序固定，不再按语言分支。
 * 名单仍是三源并发、验签后取 updatedAt 最大的那份。
 * ---------------------------------------------------------- */
describe('三源通道', () => {
  it('顺序是 GitHub、反代、码云', () => {
    expect(revokedOrder()[0]).toContain('raw.githubusercontent.com');
    expect(revokedOrder()[1]).toContain('gh-proxy.com');
    expect(revokedOrder()[2]).toContain('gitee.com');
  });

  it('反代就是 GitHub 那条加前缀，三条都在表里', () => {
    expect(REVOKED_URLS).toHaveLength(3);
    expect(REVOKED_URLS[1]).toBe(`https://gh-proxy.com/${REVOKED_URLS[0]}`);
    expect(revokedOrder()).toEqual(REVOKED_URLS);
  });
});

describe.runIf(hasKey)('三源：先回者胜', () => {
  let CODE = '';
  beforeAll(() => {
    CODE = issue({ v: 2, id: 'BZR-AF-2026-0021', name: '包仔', plan: 'lifetime' });
  });

  it('先回的可信名单立即采信，不等后到的更新名单（速度优先）', async () => {
    const calls: string[] = [];
    _setRevokedHttpForTests(async (url) => {
      calls.push(url);
      await new Promise((r) => setTimeout(r, url.includes('gitee') ? 300 : 40));
      return url.includes('gitee')
        ? signed(['BZR-AF-2026-0021'], [], 1_900_000_000_000)
        : signed([], [], 1_800_000_000_000);
    });
    /* 先回那份已验签、不早于内置版本也不早于本地 seen：按新口径立刻采信 */
    expect(await checkRevoked(CODE)).toBe('clear');
    expect(revokedCode()).toBe('');
    expect(calls).toHaveLength(3);
  });

  it('三条源都发：取版本更新的那份', async () => {
    const calls: string[] = [];
    _setRevokedHttpForTests(async (url) => {
      calls.push(url);
      await new Promise((r) => setTimeout(r, url.includes('gitee') ? 40 : 300));
      return signed(
        url.includes('gitee') ? ['BZR-AF-2026-0021'] : [],
        [],
        url.includes('gitee') ? 1_900_000_000_000 : 1_800_000_000_000,
      );
    });
    expect(await checkRevoked(CODE)).toBe('hit');
    expect(calls[0]).toContain('raw.githubusercontent.com');
    expect(calls).toHaveLength(3);
  });

  it('优先源挂了：自动用另一源那份', async () => {
    _setRevokedHttpForTests(async (url) => {
      if (url.includes('gitee')) return null;
      await new Promise((r) => setTimeout(r, 40));
      return signed(['BZR-AF-2026-0021']);
    });
    expect(await checkRevoked(CODE)).toBe('hit');
  });

  it('先到的旧名单不能把已封的码放出来', async () => {
    markRevoked(CODE, 1_900_000_000_000);
    _setRevokedHttpForTests(async (url) => {
      await new Promise((r) => setTimeout(r, url.includes('gitee') ? 40 : 200));
      return signed([], [], url.includes('gitee') ? 1_800_000_000_000 : 1_900_000_000_000);
    });
    expect(await checkRevoked(CODE)).toBe('clear');
  });
});

describe('名单解析', () => {
  /* 前两条要真签名：私钥在 scripts/keys（gitignore），干净检出 / worktree
     里没有，跑了只会拿空 key 撞 OpenSSL。有 key 才跑，与下面几组同口径。 */
  describe.runIf(hasKey)('带签名的名单', () => {
    it('合法名单原样收下', () => {
      const doc = parseRevoked(signed(['BZR-AF-2026-0021']));
      expect(doc?.ids).toEqual(['BZR-AF-2026-0021']);
      expect(doc?.updatedAt).toBe(1_800_000_000_000);
      expect(doc?.sig).toBeTruthy();
    });

    it('空数组合法（还没人被封）', () => {
      const doc = parseRevoked(signed([]));
      expect(doc?.ids).toEqual([]);
      expect(doc?.hashes).toEqual([]);
    });
  });

  it('结构不对整份作废', () => {
    expect(parseRevoked('不是 JSON')).toBeNull();
    expect(parseRevoked('[]')).toBeNull();
    expect(parseRevoked(JSON.stringify({ v: 2, updatedAt: 1, ids: [], hashes: [], sig: 'x' }))).toBeNull();
    expect(parseRevoked(JSON.stringify({ v: 1, updatedAt: 0, ids: [], hashes: [], sig: 'x' }))).toBeNull();
    expect(parseRevoked(JSON.stringify({ v: 1, updatedAt: 1, ids: [], hashes: [] }))).toBeNull();
  });

  it('单条坏只丢那一条，码号统一大写、摘要统一小写', () => {
    const raw = JSON.stringify({
      v: 1,
      updatedAt: 1_800_000_000_000,
      ids: ['bzr-af-2026-0021', 'not-a-code', 'BZR-AF-2026-0021'],
      hashes: ['ABCDEF0123456789', 'xyz', 'abcdef0123456789'],
      sig: 'x',
    });
    const doc = parseRevoked(raw);
    expect(doc?.ids).toEqual(['BZR-AF-2026-0021']);
    expect(doc?.hashes).toEqual(['abcdef0123456789']);
  });
});

describe('签名串', () => {
  it('固定格式，数组顺序无关', () => {
    const a = revokedSignText({ v: 1, updatedAt: 123, ids: ['B', 'A'], hashes: ['y', 'x'] });
    const b = revokedSignText({ v: 1, updatedAt: 123, ids: ['A', 'B'], hashes: ['x', 'y'] });
    expect(a).toBe(b);
    expect(a).toBe('bzr-revoked\n1\n123\nA,B\nx,y');
  });
});

describe.runIf(hasKey && PUB.test(embeds))('验签', () => {
  it('真签名的名单通过', async () => {
    const doc = parseRevoked(signed(['BZR-AF-2026-0021']));
    expect(doc).toBeTruthy();
    expect(await verifyRevoked(doc!)).toBe(true);
  });

  it('改过码号的名单不通过', async () => {
    const doc = parseRevoked(signed(['BZR-AF-2026-0021']));
    expect(doc).toBeTruthy();
    doc!.signIds = ['BZR-AF-2026-0099'];
    doc!.ids = ['BZR-AF-2026-0099'];
    expect(await verifyRevoked(doc!)).toBe(false);
  });

  it('名单里一条写错不会拖垮整份：按原文验签，好条目照常命中', async () => {
    /* 生产端签名脚本不过滤，运行时若先丢坏条目再验签，这条就会让
       整份名单验不过——所有新激活被拒。 */
    const doc = parseRevoked(signed(['BZR-AF-2026-0021', '写错的码号']));
    expect(doc).toBeTruthy();
    expect(await verifyRevoked(doc!)).toBe(true);
    const code = issue({ v: 2, id: 'BZR-AF-2026-0021', plan: 'lifetime' });
    expect(await revokedHit(code, doc!)).toBe(true);
  });

  it('别的私钥签的名单不通过', async () => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const other = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    const doc = parseRevoked(signed(['BZR-AF-2026-0021'], [], 1_800_000_000_000, other));
    expect(await verifyRevoked(doc!)).toBe(false);
  });
});

describe.runIf(hasKey && PUB.test(embeds))('仓库里的名单', () => {
  /* 这道断言盯的是「作者改完名单忘了重签」和「签发脚本与插件端的签名串
     不一致」——两者都会让所有人拉到的名单验签失败，而表现只是「封码没生效」，
     很难从现场看出来。 */
  it('docs/revoked.json 当前签名有效', async () => {
    const raw = readFileSync(join(here, '..', 'docs', 'revoked.json'), 'utf8');
    const doc = parseRevoked(raw);
    expect(doc).toBeTruthy();
    expect(await verifyRevoked(doc!)).toBe(true);
  });
});

describe.runIf(hasKey)('判定', () => {
  /* 在 it 里现签，别在 describe 回调顶层签：runIf 不满足时回调仍会被收集一遍，
     而 worktree 里 scripts/keys 是 gitignore 的，顶层调用会直接炸在收集期。 */
  let CODE = '';
  beforeAll(() => {
    CODE = issue({ v: 2, id: 'BZR-AF-2026-0021', name: '包仔', plan: 'lifetime' });
  });

  it('命中码号：hit，本地记住这枚码', async () => {
    setHttp(() => signed(['BZR-AF-2026-0021']));
    expect(await checkRevoked(CODE)).toBe('hit');
    expect(revokedCode()).toBe(CODE);
  });

  it('大小写不同也算命中', async () => {
    setHttp(() => signed(['bzr-af-2026-0021']));
    expect(await checkRevoked(CODE)).toBe('hit');
  });

  it('名单里没有：clear，且不动本地', async () => {
    setHttp(() => signed(['BZR-AF-2026-0099']));
    expect(await checkRevoked(CODE)).toBe('clear');
    expect(revokedCode()).toBe('');
  });

  it('两个源都挂：unknown（放行）', async () => {
    setHttp(() => null);
    expect(await checkRevoked(CODE)).toBe('unknown');
    expect(revokedCode()).toBe('');
  });

  it('假签名：unknown，不能把付费用户打回基础版', async () => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const other = privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    setHttp(() => signed(['BZR-AF-2026-0021'], [], 1_800_000_000_000, other));
    expect(await checkRevoked(CODE)).toBe('unknown');
  });

  it('旧名单：unknown（防重放，别让已封的码复活）', async () => {
    markRevoked(CODE, 1_900_000_000_000);
    setHttp(() => signed(['BZR-AF-2026-0099'], [], 1_800_000_000_000));
    expect(await checkRevoked(CODE)).toBe('unknown');
    expect(revokedCode()).toBe(CODE);
  });

  it('解封：名单里没了就清本地标记', async () => {
    markRevoked(CODE, 1_800_000_000_000);
    setHttp(() => signed([], [], 1_900_000_000_000));
    expect(await checkRevoked(CODE)).toBe('clear');
    expect(revokedCode()).toBe('');
  });

  it('同一版本再拉一次仍然判定（不能当成旧名单丢掉）', async () => {
    setHttp(() => signed(['BZR-AF-2026-0021'], [], 1_800_000_000_000));
    expect(await checkRevoked(CODE)).toBe('hit');
    expect(await checkRevoked(CODE)).toBe('hit');
  });

  it('老码没有码号：按 sha256 摘要封', async () => {
    const old = issue({ v: 1, name: '老用户' });
    const h = await codeHash(old);
    setHttp(() => signed([], [h]));
    expect(await checkRevoked(old)).toBe('hit');
    expect(revokedCode()).toBe(old);
  });

  it('老码：摘要对不上就不算命中', async () => {
    const old = issue({ v: 1, name: '老用户' });
    setHttp(() => signed([], ['0123456789abcdef']));
    expect(await checkRevoked(old)).toBe('clear');
  });
});

describe.runIf(hasKey)('后台刷新与持久化', () => {
  let CODE = '';
  beforeAll(() => {
    CODE = issue({ v: 2, id: 'BZR-AF-2026-0021', plan: 'lifetime' });
  });

  it('24 小时内不重复；force 每次真拉', async () => {
    let n = 0;
    setHttp(() => {
      n += 1;
      return signed(['BZR-AF-2026-0099']);
    });
    // 三源各自发一次（一起抓），验签后取最新
    expect(await refreshRevoked(CODE, { force: true })).toBe('clear');
    expect(n).toBe(3);
    // 24 小时内再自动查：不请求，直接 skipped（不是失败）
    expect(await refreshRevoked(CODE)).toBe('skipped');
    expect(n).toBe(3);
    // 手动核对（force）绕过 24 小时
    expect(await refreshRevoked(CODE, { force: true })).toBe('clear');
    expect(n).toBe(6);
  });

  it('拉不到不算核对成功：下一次启动还会试', async () => {
    setHttp(() => null);
    expect(await refreshRevoked(CODE)).toBe('unknown');
    setHttp(() => signed(['BZR-AF-2026-0099']));
    // 上一次没写 checkedAt，所以这次不会被 24 小时节流挡掉
    expect(await refreshRevoked(CODE)).toBe('clear');
  });

  it('本地状态写进 localStorage，重建缓存后还在', async () => {
    markRevoked(CODE, 1_800_000_000_000);
    expect(storage.getItem(REVOKED_STATE_KEY)).toContain('BZR2.');
    _resetRevokedForTests();
    expect(revokedCode()).toBe(CODE);
    expect(revokedSeenAt()).toBe(1_800_000_000_000);
    clearRevoked();
    _resetRevokedForTests();
    expect(revokedCode()).toBe('');
    // 版本号不清：解封后也不能拿旧名单回放
    expect(revokedSeenAt()).toBe(1_800_000_000_000);
  });
});

/* ------------------------------------------------------------
 * 两条绕过路径的回归（2026-11-28 审计）
 *
 *   1. 旧名单先回 → 已封码被判 clear。加速改成「先回者胜」之后，
 *      只有「本地已经封过某枚码」才拒绝旧名单；本地干净时旧名单照收。
 *   2. checkedAt 被顶到未来 → 24 小时节流永远成立，一次都不再拉名单。
 *      `now - checkedAt` 是负数，恒小于 gap。
 * ---------------------------------------------------------- */
describe.runIf(hasKey)('旧名单与未来时间（2026-11-28 审计回归）', () => {
  const ID = 'BZR-AF-2026-0383';
  let CODE = '';
  beforeAll(() => {
    CODE = issue({ v: 2, id: ID, plan: 'lifetime' });
  });

  it('本地已封过码：旧名单先回不当先回者，继续等新的', async () => {
    /* 版本号必须在内置名单之后，才能把「旧」限定在相对意义：
       绝对早于内置名单的版本一律直接拒（发布守卫），不参与先回者胜。
       reader 的口径是「本地没封过码时旧名单照收」，所以要先把 seen 顶上去。 */
    const base = BUILTIN_REVOKED_UPDATED_AT + 10_000;
    markRevoked(CODE, base + 1_000);
    const oldList = signed([], [], base);
    const newList = signed([ID], [], base + 1_000);
    setHttp(async (url) => {
      // 一个源还没同步（相对旧名单），立刻回；另一个源已同步（新名单），慢一点
      if (url.includes('gitee')) return oldList;
      await new Promise((resolve) => setTimeout(resolve, 150));
      return newList;
    });

    expect(await checkRevoked(CODE)).toBe('hit');
    expect(revokedCode()).toBe(CODE);
  });

  it('本地核对时刻在未来：不能当成「刚查过」，照常拉一次', async () => {
    storage.setItem(
      REVOKED_STATE_KEY,
      JSON.stringify({ code: '', at: 0, checkedAt: Date.now() + 400 * 86_400_000 }),
    );
    _resetRevokedForTests();

    let calls = 0;
    setHttp(() => {
      calls += 1;
      return signed([], [], 1_800_000_000_000);
    });

    expect(await refreshRevoked(CODE)).toBe('clear');
    expect(calls).toBe(3);
  });
});

/* ------------------------------------------------------------
 * 失败原因分得清（2026-11-28）：设置页要告诉用户「你的网络不通」
 * 还是「下载源暂时不可达」——这两句的下一步完全不同。
 * ---------------------------------------------------------- */
describe('核对失败原因', () => {
  it('两个源都明确断网 → offline', async () => {
    setHttp(() => ({ error: 'offline' }));
    expect(await checkRevoked('BZR2.e30.c2ln', 10)).toBe('unknown');
    expect(revokedLastFailure()).toBe('offline');
  });

  it('源超时 / 返回坏数据 → source', async () => {
    setHttp(() => ({ error: 'source' }));
    expect(await checkRevoked('BZR2.e30.c2ln', 10)).toBe('unknown');
    expect(revokedLastFailure()).toBe('source');
  });

  it.runIf(hasKey)('成功后清掉上次的失败原因', async () => {
    setHttp(() => ({ error: 'offline' }));
    await checkRevoked('BZR2.e30.c2ln', 10);
    expect(revokedLastFailure()).toBe('offline');

    setHttp(() => signed([], []));
    await checkRevoked('BZR2.e30.c2ln', 10);
    expect(revokedLastFailure()).toBeNull();
    expect(revokedCheckedAt()).toBeGreaterThan(0);
  });
});

/* ------------------------------------------------------------
 * 数据文件双写（2026-11-28）：只清 localStorage 不该让「已判死」
 * 这件事消失。正式数据里留一份，换机 / 清缓存后照样降级。
 * ---------------------------------------------------------- */
describe('停用标记双写', () => {
  it('只清 localStorage 也保留停用标记', () => {
    const data: { revoked: unknown } = { revoked: null };
    setRevokedBackend({
      read: () => data.revoked,
      write: (raw) => {
        data.revoked = raw;
      },
    });
    markRevoked('BZR2.stale.mark.c2ln', 1_800_000_000_000);
    expect(data.revoked).toMatchObject({ code: 'BZR2.stale.mark.c2ln' });

    storage.clear();
    _resetRevokedForTests();
    expect(revokedCode()).toBe('BZR2.stale.mark.c2ln');

    setRevokedBackend(null);
  });
});

describe.runIf(hasKey)('服务端封禁来源保护（2026-12-26 review）', () => {
  const ID = 'BZR-AF-2026-0021';
  let CODE = '';
  beforeAll(() => {
    CODE = issue({ v: 2, id: ID, plan: 'lifetime' });
  });

  it('旧名单里没有这枚码，也不能清掉服务端封禁标记', async () => {
    markRevoked(CODE, 1_900_000_000_000, 'server');
    expect(revokedSource()).toBe('server');
    setHttp(() => signed([], [], 1_900_000_000_000));

    /* 旧名单无权确认服务端封禁是否解除：不返回 clear，本地标记保留 */
    expect(await checkRevoked(CODE)).toBe('unknown');
    expect(revokedCode()).toBe(CODE);
    expect(revokedSource()).toBe('server');
  });

  it('旧名单也命中时，不把服务端来源降成旧名单', async () => {
    markRevoked(CODE, 1_900_000_000_000, 'server');
    setHttp(() => signed([ID], [], 1_900_000_000_000));

    expect(await checkRevoked(CODE)).toBe('hit');
    expect(revokedSource()).toBe('server');
  });

  it('旧名单来源仍可按旧名单解封', async () => {
    markRevoked(CODE, 1_900_000_000_000, 'list');
    setHttp(() => signed([], [], 1_900_000_000_000));

    expect(await checkRevoked(CODE)).toBe('clear');
    expect(revokedCode()).toBe('');
  });

  it('服务端确认有效能清掉停用标记并顶过内置快照', async () => {
    const builtinCode = issue({ v: 2, id: 'BZR-AF-2026-0056', plan: 'lifetime' });
    setHttp(() => ({ error: 'offline' }));
    expect(await checkRevoked('BZR2.e30.c2ln', 10)).toBe('unknown');
    expect(revokedLastFailure()).toBe('offline');

    markRevoked(builtinCode, 1_700_000_000_000, 'server');
    expect(builtinRevokedHit(builtinCode)).toBe(true);
    const now = Date.now() + 5000;
    clearRevokedByServer(now);

    expect(revokedCode()).toBe('');
    expect(revokedSource()).toBe('list');
    expect(revokedSeenAt()).toBeGreaterThanOrEqual(BUILTIN_REVOKED_UPDATED_AT);
    expect(builtinRevokedHit(builtinCode)).toBe(false);
    expect(revokedCheckedAt()).toBe(now);
    expect(revokedLastFailure()).toBeNull();
  });

  it('markRevokedChecked 更新核对时间并清掉失败原因（在线核对成功走它）', async () => {
    setHttp(() => ({ error: 'offline' }));
    await checkRevoked('BZR2.e30.c2ln', 10);
    expect(revokedLastFailure()).toBe('offline');

    const now = Date.now() + 1000;
    markRevokedChecked(now);
    expect(revokedCheckedAt()).toBe(now);
    expect(revokedLastFailure()).toBeNull();
  });
});
