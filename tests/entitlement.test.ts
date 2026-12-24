import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createSign } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PLAN_GROUPS,
  PLAN_TABLE,
  PURCHASE_URL,
  activateLicense,
  can,
  capLabel,
  clearLicense,
  entitlement,
  revalidateLicense,
  setEntBackend,
  setLatestVersion,
  setMinVersionBlock,
  setPluginVersion,
  setProBuild,
  tierText,
} from '../src/data/entitlement';
import { _resetRevokedForTests, _setRevokedHttpForTests } from '../src/data/revoked';
import { _setUpdateHttpForTests, readUpdateState, writeUpdateState } from '../src/data/plugin-update';

const here = dirname(fileURLToPath(import.meta.url));
const keyPath = join(here, '..', 'scripts', 'keys', 'private.pem');
const hasKey = existsSync(keyPath);
const keyPem = hasKey ? readFileSync(keyPath, 'utf8') : '';

const b64url = (buf: Buffer): string =>
  buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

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

function issue(payload: object): string {
  const payloadBytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const signer = createSign('sha256');
  signer.update(payloadBytes);
  const sig = derToP1363(signer.sign({ key: keyPem, dsaEncoding: 'der' }));
  return `BZR1.${b64url(payloadBytes)}.${b64url(sig)}`;
}

/**
 * 停用名单：默认给一份**合法空名单**，让 `activateLicense` 的「必须联网
 * 核对」能过。命中 / 拉不到 / 解封这些分支在 `tests/entitlement-revoked.test.ts`
 * 单独测，别把两份测试的桩混在一起。
 */
function signedEmptyRevoked(updatedAt = 1_800_000_000_000): string {
  const text = ['bzr-revoked', '1', String(updatedAt), '', ''].join('\n');
  const signer = createSign('sha256');
  signer.update(Buffer.from(text, 'utf8'));
  const sig = derToP1363(signer.sign({ key: keyPem, dsaEncoding: 'der' }));
  return JSON.stringify({ v: 1, updatedAt, ids: [], hashes: [], sig: b64url(sig) });
}

beforeEach(() => {
  _resetRevokedForTests();
  _setRevokedHttpForTests(async () => (hasKey ? signedEmptyRevoked() : null));
  /* 最新版缓存存在 localStorage 里：node 环境没有它，这里给每个测试一份干净的。
     试用判定与更新提醒共用这份状态，测试也就共用同一个桩。
     有的 worker 里 setup 的 window 没落到 globalThis 上，先补一个再挂 storage。 */
  const g = globalThis as unknown as { window?: unknown; localStorage?: Storage };
  if (typeof g.window === 'undefined') g.window = g;
  const store = new Map<string, string>();
  g.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  } as unknown as Storage;
  /* 默认永不联网：需要预置缓存，避免测试去碰真实 CDN */
  _setUpdateHttpForTests(async () => null);
  /* 最新版是模块级状态，测试之间必须归零，否则上一个用例的缓存会串过来 */
  setLatestVersion('');
});

/**
 * 回归目标：**激活入口那条路也要真的解锁**。
 *
 * 以前的 bug 是 verifyLicense 通过后只把码写进 settings，entitlement 里仍然是
 * 空的，于是界面显示「已激活」、can() 恒 false。这里从激活入口一路断言到 can()。
 */
describe('激活入口', () => {
  it('非法码不写 entitlement，can() 仍为 false', async () => {
    setProBuild(true);
    clearLicense();
    const res = await activateLicense('BZR1.not-a-real-code.not-a-real-sig');
    expect(res.ok).toBe(false);
    expect(entitlement().license).toBe('');
    expect(can('stats')).toBe(false);
  });

  it('空码给出人话而不是抛错', async () => {
    setProBuild(true);
    clearLicense();
    const res = await activateLicense('   ');
    expect(res.ok).toBe(false);
    expect(res.message).toContain('激活码');
  });
});

describe.runIf(hasKey)('激活入口（端到端，需要 scripts/keys 私钥）', () => {
  it('合法码：写进 entitlement，can() 立即变 true', async () => {
    setProBuild(true);
    clearLicense();
    const res = await activateLicense(issue({ v: 1, name: '包仔' }));
    expect(res.ok).toBe(true);
    expect(entitlement().tier).toBe('paid');
    expect(entitlement().name).toBe('包仔');
    expect(can('stats')).toBe(true);
  });

  it('过期码：拒绝且清空，不会留下半个已激活状态', async () => {
    setProBuild(true);
    clearLicense();
    const res = await activateLicense(issue({ v: 1, name: '包仔', exp: Date.now() - 86_400_000 }));
    expect(res.ok).toBe(false);
    expect(res.message).toContain('过期');
    expect(entitlement().tier).toBe('free');
  });
});

/* ───────────── 验签三态（A10） ───────────── */

/**
 * 以前的漏洞：`entitlement()` 是同步的，只能拆 payload 不能验签，而 payload
 * 是码里的明文——手写一段 `{"v":1}` 的 base64，再把 checkedTs 填成今天，
 * 就「已激活」了。现在多一道 `verify`：没验过、验不过都不放行。
 */
describe('验签三态（A10）', () => {
  /** 结构合法、签名是假的：parseLicense 认，verifyLicense 不认 */
  const forged =
    'BZR1.' +
    b64url(Buffer.from(JSON.stringify({ v: 1, name: '白嫖' }), 'utf8')) +
    '.' +
    b64url(Buffer.alloc(64, 7));

  it('手填 checkedTs + 伪造 payload：验签没跑过时 can() 为 false', () => {
    setProBuild(true);
    setEntBackend({
      read: () => snapshot({ license: forged, checkedTs: Date.now() }),
      write: () => undefined,
    });
    expect(entitlement().verify).toBe('pending');
    expect(entitlement().tier).toBe('free');
    expect(can('stats')).toBe(false);
  });

  it.runIf(hasKey)('验签不过：verify 变 failed，can() 仍为 false，码被清掉', async () => {
    setProBuild(true);
    setEntBackend({
      read: () => snapshot({ license: forged, checkedTs: Date.now() }),
      write: () => undefined,
    });
    const res = await revalidateLicense();
    expect(res.changed).toBe(true);
    expect(entitlement().verify).toBe('failed');
    expect(can('stats')).toBe(false);
    expect(entitlement().license).toBe('');
  });

  it.runIf(hasKey)('真码验过之后才放行', async () => {
    setProBuild(true);
    let written: unknown = null;
    setEntBackend({
      read: () => snapshot({ license: issue({ v: 1, name: '包仔' }), checkedTs: Date.now() }),
      write: (raw) => {
        written = raw;
      },
    });
    expect(entitlement().verify).toBe('pending');
    expect(can('stats')).toBe(false); // 首帧不放行

    await revalidateLicense();
    expect(entitlement().verify).toBe('ok');
    expect(can('stats')).toBe(true);
    /* 验签通过本身不改码。2026-11-22 起会顺手补一笔「档位成因」给 bz 的探针
       （它读 data.json，读不到内存），写一次就够——第二次重验不该再动文件。 */
    expect((written as { tierReason?: string } | null)?.tierReason).toBe('ok');
    const afterFirst = written;
    await revalidateLicense();
    expect(written).toBe(afterFirst);
  });

  it.runIf(hasKey)('过期码：verify 是 ok（签名是真的），但 tier 是 free', async () => {
    setProBuild(true);
    setEntBackend({
      read: () => snapshot({ license: issue({ v: 1, name: '包仔', exp: Date.now() - 86_400_000 }), checkedTs: 1 }),
      write: () => undefined,
    });
    await revalidateLicense();
    expect(entitlement().verify).toBe('ok');
    expect(entitlement().tier).toBe('free');
    expect(can('stats')).toBe(false);
    expect(entitlement().license).not.toBe(''); // 码留着，续费后不用重填
  });
});

describe('发行信息', () => {
  it('购买链接指向当前在售的店铺页', () => {
    // 用户点「去购买」要一步落到能下单的那一页；换渠道只改这一处。
    expect(PURCHASE_URL).toBe('https://wzyp.cn/shop/IFCEI5I3');
  });
});

describe('界面文案', () => {
  it('全书鸟瞰不再混英文（Book Map 只在代码里当标识）', () => {
    /* 2026-11-21 下放基础版后不再有 cap：行名本身要写中文，两栏都打勾。 */
    const row = PLAN_TABLE.find((r) => r.key === 'bookmap');
    expect(row?.name).not.toMatch(/Book\s*Map/i);
    expect(row?.name).toContain('全书鸟瞰');
    expect(row?.free).toBe('yes');
    expect(row?.pro).toBe('yes');
    expect(row?.cap).toBeUndefined();
  });

  it('功能名只用短名，不带括号补充说明', () => {
    /* 唯一例外：formats 括号里是「Kindle 系」这一族的扩展名枚举。
       2026-11-14 起 kb 的「（需另装 bz）」不再写进行名，改走行尾小字。 */
    const ALLOWED = new Set(['formats']);
    for (const row of PLAN_TABLE) {
      if (ALLOWED.has(row.key)) continue;
      expect(row.name, row.name).not.toMatch(/[（(]/);
    }
  });

  it('脚注浮窗属于基础版，且排在第一个付费项前面', () => {
    const footnote = PLAN_TABLE.findIndex((r) => r.name.includes('脚注'));
    expect(footnote).toBeGreaterThan(-1);
    expect(PLAN_TABLE[footnote].free).toBe('yes');
    const firstPaid = PLAN_TABLE.findIndex((r) => r.free === 'no');
    expect(footnote).toBeLessThan(firstPaid);
  });

  it('追问单独一行，紧跟在 AI 全书问答上面', () => {
    /* 2026-11-22：解释 / 翻译 / 摘要下放基础版，追问留高级版并单独成行。
       原来四件事共用一个勾，用户看不出买了能多出哪一下。 */
    const follow = PLAN_TABLE.findIndex((r) => r.cap === 'aiAsk');
    const book = PLAN_TABLE.findIndex((r) => r.cap === 'ai');
    expect(follow).toBeGreaterThan(-1);
    expect(book).toBe(follow + 1);
    expect(PLAN_TABLE[follow].name).toContain('追问');
    expect(PLAN_TABLE[follow].free).toBe('no');
    expect(PLAN_TABLE[book].name).toContain('AI 全书问答');
    /* 2026-11-16：卖点从「AI 全书问答」这五个字换成「四种依据」那句话 */
    expect(capLabel('ai')).toContain('依据');
  });

  it('分类管理是「阅读与书架」段最后一行，两栏都打勾', () => {
    /* 1.0.0：书摘图片下放免费区，插在脚注浮窗与分类管理之间，所以
       「紧跟脚注浮窗」不再成立。真正要守的是「它在免费段最末」——
       后面一行就是付费的「更多格式」，免费项不许漏到付费段里去。 */
    const read = PLAN_GROUPS.find((g) => g.key === 'read');
    expect(read?.rows.at(-1)).toBe('classify');
    const classify = PLAN_TABLE.find((r) => r.key === 'classify');
    expect(classify?.name).toBe('分类管理：自建分类归书');
    expect(classify?.free).toBe('yes');
    expect(classify?.pro).toBe('yes');
    /* 基础版行不挂 cap：它没有「被拦下」的时刻 */
    expect(classify?.cap).toBeUndefined();
  });

  it('更多格式仍是「导入」段首行，挂自己的格式能力位', () => {
    /* 2026-11-21 重排后「排版」段里已有付费行（竖排 / 并排），
       全表第一个付费项不再是 formats；这里改成校验它自己的位置与能力位。 */
    const formats = PLAN_TABLE.find((r) => r.key === 'formats');
    expect(formats?.name).toContain('Kindle');
    expect(formats?.cap).toBe('fullFormats');
    const imp = PLAN_GROUPS.find((g) => g.key === 'import');
    expect(imp?.rows[0]).toBe('formats');
  });

  it('对照表不再单列向量检索，知识库后面是听书，表到听书结束', () => {
    expect(PLAN_TABLE.some((r) => r.name.includes('向量'))).toBe(false);
    const kbAt = PLAN_TABLE.findIndex((r) => r.key === 'kb');
    expect(kbAt).toBeGreaterThan(-1);
    expect(PLAN_TABLE[kbAt]?.name).toBe('AI 知识库：增量阅读、知识输入、整理与输出的闭环');
    /* 2026-11-21：AI 段收在知识库；后面是听书。2026-12-10 起路线图段整段
       去掉，表就收在「离线听书」这一行。 */
    expect(PLAN_TABLE[kbAt + 1]?.key).toBe('tts');
    expect(PLAN_TABLE.at(-1)?.key).toBe('ttsOffline');
  });

  it('统计那一行写全：字数速度、节律热力、分类与成就', () => {
    const stats = PLAN_TABLE.find((r) => r.cap === 'stats');
    expect(stats?.name).toBe('统计回顾：字数速度、节律热力、分类与成就');
    /* 被锁时弹层显示的那句卖点，得说现在真正在卖的东西——
       六页签、24 小时节律、年度热力、预计读完与徽章，别退回「时长趋势」。 */
    expect(capLabel('stats')).toContain('24 小时节律');
    expect(capLabel('stats')).toContain('18 枚成就');
  });

  it('书摘图片下放基础版：两栏都能用，不挂能力位', () => {
    const card = PLAN_TABLE.find((r) => r.key === 'card');
    expect(card?.name).toBe('划线做成书摘图片');
    expect(card?.free).toBe('yes');
    expect(card?.cap).toBeUndefined();
  });

  it('每个付费行都能被高亮：组里至少一行挂 cap，且 cap 不重复', () => {
    /* 2026-11-10 起不再是「每行各挂一个」：PDF 整段共用一个拦点（打开 PDF），
       基础版根本进不了 PDF，缩略图 / 导出这些按钮对他们不存在，给每行各配一个
       能力位只是摆样子。改成按组校验——付费段的头一行必须能高亮。 */
    for (const g of PLAN_GROUPS) {
      const rows = g.rows.map((k) => PLAN_TABLE.find((r) => r.key === k));
      /* 付费行 = 基础版没有、高级版有。探索中的行两版都没有（还没实现），
         既不参与合计，也没有可高亮的入口，按组校验时要排除。 */
      const paid = rows.filter((r) => r?.free === 'no' && r?.pro === 'yes');
      if (!paid.length) continue;
      expect(paid.some((r) => !!r?.cap), `组 ${g.key} 没有一行能高亮`).toBe(true);
    }
    const caps = PLAN_TABLE.map((r) => r.cap).filter((c): c is NonNullable<typeof c> => !!c);
    expect(new Set(caps).size).toBe(caps.length);
    /* 基础版行不该挂 cap：它们没有「被拦下」的时刻 */
    for (const r of PLAN_TABLE.filter((r) => r.free === 'yes')) expect(r.cap).toBeUndefined();
  });
});

/* ───────────── 授权存哪（P1-05 / P1-06） ───────────── */

function snapshot(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    installId: 'i-test',
    activeDays: [],
    lastSeenTs: 1,
    clockAnomaly: 0,
    trialVoid: false,
    license: '',
    checkedTs: 0,
    ...over,
  };
}

afterEach(() => setEntBackend(null));

describe('授权存 data.json 而不是 localStorage（P1-06）', () => {
  it('后端里有码就直接认，不必等 localStorage', () => {
    setProBuild(true);
    setEntBackend({ read: () => snapshot({ license: 'BZR1.a.b', checkedTs: 5 }), write: () => undefined });
    expect(entitlement().license).toBe('BZR1.a.b');
  });

  it('激活成功后码写进后端（宿主落盘 data.json），不碰业务设置', async () => {
    if (!hasKey) return;
    setProBuild(true);
    let written: unknown = null;
    setEntBackend({
      read: () => snapshot(),
      write: (raw) => {
        written = raw;
      },
    });
    const res = await activateLicense(issue({ v: 1, name: '包仔' }));
    expect(res.ok).toBe(true);
    expect((written as { license?: string })?.license).toBeTruthy();
    expect(entitlement().tier).toBe('paid');
  });

  it('后端为空时才用 localStorage 镜像兜底', () => {
    const g = globalThis as { window?: { localStorage?: unknown } };
    const store = new Map<string, string>();
    g.window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
      },
    };
    store.set('bzs-entitlement-v1', JSON.stringify(snapshot({ license: 'BZR1.mirror.b', checkedTs: 7 })));
    setProBuild(true);
    setEntBackend({ read: () => null, write: () => undefined });
    expect(entitlement().license).toBe('BZR1.mirror.b');
    delete g.window;
  });
});

describe.runIf(hasKey)('到期不清码（P1-05）', () => {
  it('过期码：验签不过但码留着，只是降级——续费后不用重新找码', async () => {
    setProBuild(true);
    const code = issue({ v: 1, name: '包仔', exp: Date.now() - 86_400_000 });
    setEntBackend({ read: () => snapshot({ license: code, checkedTs: 1 }), write: () => undefined });

    const r = await revalidateLicense();
    expect(r.changed).toBe(false);
    expect(r.reason).toBe('expired');
    expect(entitlement().license).toBe(code); // 码还在
    expect(entitlement().tier).toBe('free'); // 但功能锁上
  });

  it('伪造码：验签不过就清掉，不给「已激活但功能全锁」的错觉', async () => {
    setProBuild(true);
    const forged = `BZR1.${b64url(Buffer.from('{"v":1,"name":"冒充"}'))}.${b64url(Buffer.alloc(64))}`;
    let cleared = false;
    setEntBackend({
      read: () => snapshot({ license: forged, checkedTs: 1 }),
      write: (raw) => {
        cleared = !(raw as { license?: string }).license;
      },
    });

    const r = await revalidateLicense();
    expect(r.changed).toBe(true);
    expect(r.reason).toBe('invalid');
    expect(cleared).toBe(true);
    expect(entitlement().license).toBe('');
  });

  /* 2026-11-08 改口径（A10）：env-error 以前保留「上次验过了」的结论，
     于是让 WebCrypto 抖一下就能白嫖高级功能。现在码不动（环境抖了不是码假），
     但验签结论落到 failed，can() / tier 一律不放行，等下一次启动重新验。 */
  it('验签环境异常（WebCrypto 抛错）：码留着，但不放行', async () => {
    setProBuild(true);
    const code = issue({ v: 1, name: '包仔' });
    setEntBackend({ read: () => snapshot({ license: code, checkedTs: 1 }), write: () => undefined });

    const real = globalThis.crypto;
    Object.defineProperty(globalThis, 'crypto', {
      value: { subtle: { verify: () => Promise.reject(new Error('boom')), importKey: real.subtle.importKey.bind(real.subtle) } },
      configurable: true,
      writable: true,
    });
    try {
      const r = await revalidateLicense();
      expect(r.changed).toBe(false);
      expect(r.reason).toBe('env-error');
      expect(entitlement().license).toBe(code); // 码不清：环境的问题，不是码的问题
      expect(entitlement().verify).toBe('failed');
      expect(entitlement().tier).not.toBe('paid'); // 沿用上次结论就是给伪造开门
    } finally {
      Object.defineProperty(globalThis, 'crypto', { value: real, configurable: true, writable: true });
    }
  });
});

/* ───────────── 赞助人标识（2026-11-09） ───────────── */

/**
 * 商品页口径：这批码「额外在插件中标识赞助人身份」；想要定制昵称的人另发带 name 的码。
 * 所以两种码都要成立——只有 patron、或 patron + name。
 */
describe.runIf(hasKey)('赞助人标识', () => {
  it('只带 patron：状态行写出「赞助人」，高级功能照常解锁', async () => {
    setProBuild(true);
    setEntBackend({ read: () => snapshot(), write: () => undefined });
    const res = await activateLicense(issue({ v: 2, id: 'BZR-AF-2026-0125', patron: true, plan: 'lifetime' }));
    expect(res.ok).toBe(true);
    expect(entitlement().patron).toBe(true);
    expect(tierText()).toContain('赞助人');
    expect(can('stats')).toBe(true);
  });

  it('patron + name：昵称与赞助人同时出现', async () => {
    setProBuild(true);
    setEntBackend({ read: () => snapshot(), write: () => undefined });
    await activateLicense(issue({ v: 2, id: 'BZR-SP-2026-0001', name: '小明', patron: true, plan: 'lifetime' }));
    const text = tierText();
    expect(text).toContain('小明');
    expect(text).toContain('赞助人');
  });

  it('老码没有 patron：状态行不出现「赞助人」', async () => {
    setProBuild(true);
    setEntBackend({ read: () => snapshot(), write: () => undefined });
    await activateLicense(issue({ v: 2, id: 'BZR-AF-2026-0124', plan: 'lifetime' }));
    expect(entitlement().patron).toBe(false);
    expect(tierText()).not.toContain('赞助人');
  });
});


/* 2026-11-22 口径：试用码必须是最新版才能用；永久码与赞助人码不受限。
   最新版走 plugin-update 的缓存，这里预置缓存、并注入「永不联网」的 HTTP，
   让判定可重复。 */
describe.runIf(hasKey)('试用码必须最新版', () => {
  const trial = (over: object = {}): string =>
    issue({
      v: 2,
      id: 'BZR-TR-2026-0001',
      plan: 'trial',
      exp: Date.now() + 3 * 86_400_000,
      ...over,
    });

  function mount(code: string): void {
    setProBuild(true);
    setEntBackend({
      read: () => snapshot({ license: code, checkedTs: 1 }),
      write: () => undefined,
    });
  }

  /** 预置「上次成功拿到的线上版本」，24 小时内 ensureLatestVersion 不再请求 */
  function seedLatest(latest: string): void {
    writeUpdateState({ checkedAt: Date.now(), notified: '', latest });
  }

  afterEach(() => {
    setPluginVersion('');
    _setUpdateHttpForTests(null);
  });

  it('当前就是最新版：解锁，状态行写试用与剩余天数', async () => {
    setPluginVersion('1.6.0');
    seedLatest('1.6.0');
    expect(readUpdateState().latest).toBe('1.6.0');
    mount(trial());
    await revalidateLicense();
    const v = entitlement();
    expect(v.verify).toBe('ok');
    expect(v.tier).toBe('paid');
    expect(v.trial).toBe(true);
    expect(v.trialBlock).toBe('none');
    expect(v.trialDaysLeft).toBeGreaterThanOrEqual(2);
    expect(can('stats')).toBe(true);
    expect(tierText(v)).toContain('试用');
    expect(tierText(v)).toContain('需保持最新版');
  });

  it('线上有新版本：锁高级功能、保留码、状态行让用户先更新', async () => {
    setPluginVersion('1.5.0');
    seedLatest('1.6.0');
    mount(trial());
    await revalidateLicense();
    const v = entitlement();
    expect(v.verify).toBe('ok');
    expect(v.tier).toBe('free');
    expect(v.license).not.toBe('');
    expect(v.trialBlock).toBe('outdated');
    expect(can('stats')).toBe(false);
    expect(tierText(v)).toContain('要求最新版');
    expect(tierText(v)).toContain('1.6.0');
  });

  it('当前版本高于线上（自测构建）：算最新，照常解锁', async () => {
    setPluginVersion('1.7.0');
    seedLatest('1.6.0');
    mount(trial());
    await revalidateLicense();
    expect(entitlement().trialBlock).toBe('none');
    expect(can('stats')).toBe(true);
  });

  it('拿不到线上版本：锁，并提示联网确认', async () => {
    setPluginVersion('1.6.0');
    (globalThis as unknown as { localStorage: Storage }).localStorage.removeItem('bz-reader:update-check:v1');
    mount(trial());
    await revalidateLicense();
    const v = entitlement();
    expect(v.trialBlock).toBe('unknown');
    expect(can('stats')).toBe(false);
    expect(tierText(v)).toContain('联网');
  });

  it('更新到最新版后自动恢复，不用换码', async () => {
    setPluginVersion('1.5.0');
    seedLatest('1.6.0');
    mount(trial());
    await revalidateLicense();
    expect(can('stats')).toBe(false);
    setPluginVersion('1.6.0');
    expect(entitlement().trialBlock).toBe('none');
    expect(can('stats')).toBe(true);
  });

  it('永久码与赞助人码一概不看最新版', async () => {
    for (const extra of [{}, { patron: true }]) {
      setPluginVersion('1.5.0');
      seedLatest('1.6.0');
      mount(issue({ v: 2, id: 'BZR-O-9', plan: 'lifetime', ...extra }));
      await revalidateLicense();
      expect(entitlement().trial).toBe(false);
      expect(entitlement().trialBlock).toBe('none');
      expect(entitlement().unlocked).toBe(true);
    }
  });

  it('过期的试用码先说「试用已结束」，不抢版本原因', async () => {
    setPluginVersion('1.5.0');
    seedLatest('1.6.0');
    mount(trial({ exp: Date.now() - 86_400_000 }));
    await revalidateLicense();
    expect(tierText(entitlement())).toContain('试用已结束');
  });

  it('激活入口：版本落后拒绝，且不写码', async () => {
    setPluginVersion('1.5.0');
    seedLatest('1.6.0');
    setProBuild(true);
    setEntBackend({ read: () => snapshot(), write: () => undefined });
    const res = await activateLicense(trial());
    expect(res.ok).toBe(false);
    expect(res.message).toContain('要求最新版');
    expect(entitlement().license).toBe('');
  });

  it('激活入口：拿不到最新版也拒绝', async () => {
    setPluginVersion('1.5.0');
    (globalThis as unknown as { localStorage: Storage }).localStorage.removeItem('bz-reader:update-check:v1');
    setProBuild(true);
    setEntBackend({ read: () => snapshot(), write: () => undefined });
    const res = await activateLicense(trial());
    expect(res.ok).toBe(false);
    expect(res.message).toContain('联网');
  });

  it('激活入口：最新版通过', async () => {
    setPluginVersion('1.6.0');
    seedLatest('1.6.0');
    setProBuild(true);
    setEntBackend({ read: () => snapshot(), write: () => undefined });
    const res = await activateLicense(trial());
    expect(res.ok).toBe(true);
    expect(entitlement().license).not.toBe('');
  });
});

/* 2026-12-24：服务端策略 minPluginVersion —— 插件版本低于门槛时临时关闭高级功能。 */
describe.runIf(hasKey)('minPluginVersion 最低版本锁', () => {
  afterEach(() => setMinVersionBlock(false));

  it('锁定后高级功能关闭并给出提示，解除后恢复', async () => {
    setProBuild(true);
    setEntBackend({ read: () => snapshot(), write: () => undefined });
    const res = await activateLicense(issue({ v: 2, id: 'BZR-AF-2026-0124', plan: 'lifetime' }));
    expect(res.ok).toBe(true);
    expect(can('stats')).toBe(true);

    setMinVersionBlock(true);
    expect(entitlement().unlocked).toBe(false);
    expect(entitlement().minVersionBlock).toBe(true);
    expect(can('stats')).toBe(false);
    expect(tierText()).toContain('版本过低');

    setMinVersionBlock(false);
    expect(entitlement().unlocked).toBe(true);
    expect(can('stats')).toBe(true);
  });
});

