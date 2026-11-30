import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { App } from 'obsidian';
import type { ReaderBook } from '../src/data/schema';
import { FakeAdapter } from './helpers/fake-adapter';

/* cover.ts 顶部 import 了 engine/foliate（会拉整个 vendor 运行时），
   node 测试里换成桩：只关心缓存与降级行为，不关心解 zip。 */
const { makeBookMock } = vi.hoisted(() => ({ makeBookMock: vi.fn() }));
vi.mock('../src/engine/foliate', () => ({ makeBook: makeBookMock }));

import { coverUrl, ensureCoverFromFoliate, releaseCovers, removeCustomCover, writeCustomCover } from '../src/data/cover';

function makeApp(adapter: FakeAdapter): App {
  return { vault: { adapter, configDir: '.obsidian' } } as unknown as App;
}

function bookOf(id: string, path: string, size: number): ReaderBook {
  return {
    id,
    meta: { title: id },
    fileRef: { vaultPath: path, format: 'epub', size },
    reading: { position: { percent: 0 }, stats: { totalReadTime: 0, lastReadTime: 0 }, sessions: [] },
    notes: { highlights: [], excerpts: [], bookmarks: [] },
    addedAt: 1,
    updatedAt: 1,
  };
}

/** 解不出封面（null）的假 foliate 书 */
function noCover(): { getCover: () => Promise<null>; destroy: () => void } {
  return { getCover: async () => null, destroy: () => undefined };
}

beforeEach(() => {
  makeBookMock.mockReset();
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:cover/${Math.random()}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
});

afterEach(() => {
  releaseCovers();
});

describe('封面失败负缓存（A-18）', () => {
  it('一次取不到后，下次书架重绘不再 readBinary + 解 zip', async () => {
    const adapter = new FakeAdapter();
    adapter.files.set('书/a.epub', 'epub-bytes');
    makeBookMock.mockResolvedValue(noCover());
    const readBinary = vi.spyOn(adapter, 'readBinary');
    const book = bookOf('b1', '书/a.epub', 10);

    expect(await coverUrl(makeApp(adapter), book)).toBeNull();
    expect(readBinary).toHaveBeenCalledTimes(1);
    expect(makeBookMock).toHaveBeenCalledTimes(1);

    expect(await coverUrl(makeApp(adapter), book)).toBeNull();
    expect(readBinary).toHaveBeenCalledTimes(1); // 命中负缓存，没有重读整本
    expect(makeBookMock).toHaveBeenCalledTimes(1);
  });

  it('文件 mtime 变了（书被重新导入）才重试', async () => {
    const adapter = new FakeAdapter();
    adapter.files.set('书/a.epub', 'epub-bytes');
    makeBookMock.mockResolvedValue(noCover());
    const readBinary = vi.spyOn(adapter, 'readBinary');
    const book = bookOf('b1', '书/a.epub', 10);

    await coverUrl(makeApp(adapter), book);
    expect(readBinary).toHaveBeenCalledTimes(1);

    adapter.bump('书/a.epub');
    await coverUrl(makeApp(adapter), book);
    expect(readBinary).toHaveBeenCalledTimes(2);
  });

  it('size 变了（同名不同版本）也重试', async () => {
    const adapter = new FakeAdapter();
    adapter.files.set('书/a.epub', 'epub-bytes');
    makeBookMock.mockResolvedValue(noCover());
    const readBinary = vi.spyOn(adapter, 'readBinary');
    const book = bookOf('b1', '书/a.epub', 10);

    await coverUrl(makeApp(adapter), book);
    book.fileRef.size = 999;
    await coverUrl(makeApp(adapter), book);
    expect(readBinary).toHaveBeenCalledTimes(2);
  });
});

/* ── A13：内存缓存与磁盘缓存同 key（id+size） ───────────────── */

describe('内存缓存 key 与磁盘一致（A13）', () => {
  it('同一个 id、文件换了版本（size 变了）就重新解封面', async () => {
    makeBookMock.mockResolvedValue({
      getCover: async () => new Blob(['img'], { type: 'image/png' }),
      destroy: () => undefined,
    });
    const adapter = new FakeAdapter();
    adapter.files.set('书/a.epub', 'epub-bytes');
    const app = makeApp(adapter);
    const book = bookOf('b1', '书/a.epub', 10);

    const first = await coverUrl(app, book);
    expect(first).toBeTruthy();

    /* 以前 MEM 只按 book.id 存：书换了版本，内存里那张旧图会一直顶着新书
       显示到下次重启（磁盘缓存早就按 id-size 换新了）。 */
    book.fileRef.size = 999;
    const second = await coverUrl(app, book);
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
    expect(makeBookMock).toHaveBeenCalledTimes(2);
  });
});

describe('封面内存 LRU（A-19）', () => {
  it('第 61 本书进来时释放第 1 个 objectURL，内存不会无限涨', async () => {
    makeBookMock.mockResolvedValue({
      getCover: async () => new Blob(['img'], { type: 'image/png' }),
      destroy: () => undefined,
    });
    const adapter = new FakeAdapter();
    const app = makeApp(adapter);

    for (let i = 0; i < 61; i += 1) {
      const path = `书/b${i}.epub`;
      adapter.files.set(path, 'epub-bytes');
      expect(await coverUrl(app, bookOf(`b${i}`, path, 10))).toMatch(/^blob:cover\//);
    }

    const created = vi.mocked(URL.createObjectURL).mock.results.map((r) => r.value as string);
    const revoked = vi.mocked(URL.revokeObjectURL).mock.calls.map((c) => c[0]);
    expect(created).toHaveLength(61);
    expect(revoked).toContain(created[0]);
    expect(revoked).not.toContain(created[60]);
  });

  it('releaseCovers() 释放全部 objectURL', async () => {
    makeBookMock.mockResolvedValue({
      getCover: async () => new Blob(['img'], { type: 'image/png' }),
      destroy: () => undefined,
    });
    const adapter = new FakeAdapter();
    adapter.files.set('书/a.epub', 'epub-bytes');
    const url = await coverUrl(makeApp(adapter), bookOf('b1', '书/a.epub', 10));
    expect(url).toBeTruthy();

    releaseCovers();

    expect(vi.mocked(URL.revokeObjectURL).mock.calls.map((c) => c[0])).toContain(url);
  });
});

/* ── 自定义封面（2026-11-30 review R4/R9/R11） ──────────────────
 * 三件事一起钉住：
 *   1. 写新图失败时旧图不能先被删掉（以前顺序反了，失败等于丢封面）；
 *   2. 自定义封面读不到时回退原书封面，别永久破图；
 *   3. 打开书时不要拿原书封面缓存去覆盖用户自定义的路径。 */

const CUSTOM_DIR = 'bz-reader/storage/covers';

function customBook(): ReaderBook {
  const b = bookOf('b1', '书/a.epub', 10);
  b.meta.coverEdited = true;
  b.meta.coverPath = `${CUSTOM_DIR}/custom-b1.jpg`;
  return b;
}

function coverBlob(): Blob {
  return new Blob(['img'], { type: 'image/png' });
}

describe('自定义封面写盘（R9）', () => {
  it('先写新图，成功后再清掉同 id 的旧扩展名', async () => {
    const adapter = new FakeAdapter();
    const app = makeApp(adapter);
    const b = bookOf('b1', '书/a.epub', 10);
    const first = await writeCustomCover(app, b, new TextEncoder().encode('jpg-old').buffer as ArrayBuffer, 'jpg');
    expect(first).toBe(`${CUSTOM_DIR}/custom-b1.jpg`);
    const second = await writeCustomCover(app, b, new TextEncoder().encode('png-new').buffer as ArrayBuffer, 'png');
    expect(second).toBe(`${CUSTOM_DIR}/custom-b1.png`);
    expect(adapter.files.has(`${CUSTOM_DIR}/custom-b1.jpg`)).toBe(false);
    expect(adapter.files.has(`${CUSTOM_DIR}/custom-b1.png`)).toBe(true);
  });

  it('新图写失败时旧封面还在（以前先删后写，失败连旧图一起没了）', async () => {
    const adapter = new FakeAdapter();
    const app = makeApp(adapter);
    const b = bookOf('b1', '书/a.epub', 10);
    await writeCustomCover(app, b, new TextEncoder().encode('old').buffer as ArrayBuffer, 'jpg');
    vi.spyOn(adapter, 'writeBinary').mockRejectedValueOnce(new Error('disk full'));
    const out = await writeCustomCover(app, b, new TextEncoder().encode('new').buffer as ArrayBuffer, 'png');
    expect(out).toBeNull();
    expect(adapter.files.get(`${CUSTOM_DIR}/custom-b1.jpg`)).toBe('old');
  });

  it('同扩展名覆盖写失败时旧封面也还在（临时文件 + rename 的由来）', async () => {
    const adapter = new FakeAdapter();
    const app = makeApp(adapter);
    const b = bookOf('b1', '书/a.epub', 10);
    await writeCustomCover(app, b, new TextEncoder().encode('old').buffer as ArrayBuffer, 'jpg');
    vi.spyOn(adapter, 'writeBinary').mockRejectedValueOnce(new Error('disk full'));
    const out = await writeCustomCover(app, b, new TextEncoder().encode('new').buffer as ArrayBuffer, 'jpg');
    expect(out).toBeNull();
    expect(adapter.files.get(`${CUSTOM_DIR}/custom-b1.jpg`)).toBe('old');
  });

  it('删除只删这本书的 custom 文件，不误删别的书', async () => {
    const adapter = new FakeAdapter();
    const app = makeApp(adapter);
    const a = bookOf('b1', '书/a.epub', 10);
    const other = bookOf('b10', '书/b.epub', 10);
    await writeCustomCover(app, a, new TextEncoder().encode('a').buffer as ArrayBuffer, 'jpg');
    await writeCustomCover(app, other, new TextEncoder().encode('b').buffer as ArrayBuffer, 'jpg');
    await removeCustomCover(app, a);
    expect(adapter.files.has(`${CUSTOM_DIR}/custom-b1.jpg`)).toBe(false);
    expect(adapter.files.has(`${CUSTOM_DIR}/custom-b10.jpg`)).toBe(true);
  });
});

describe('自定义封面的读取与回退（R4/R11）', () => {
  it('coverUrl 优先返回上传的封面', async () => {
    const adapter = new FakeAdapter();
    adapter.files.set(`${CUSTOM_DIR}/custom-b1.jpg`, 'custom-bytes');
    const url = await coverUrl(makeApp(adapter), customBook());
    expect(url).toMatch(/^blob:cover\//);
    expect(makeBookMock).not.toHaveBeenCalled();
  });

  it('自定义封面文件丢了：回退原书封面，并清掉死路径与标记（R11）', async () => {
    const adapter = new FakeAdapter();
    adapter.files.set('书/a.epub', 'epub-bytes');
    makeBookMock.mockResolvedValue({ getCover: async () => coverBlob(), destroy: () => undefined });
    const b = customBook(); // coverPath 指向不存在的文件
    const url = await coverUrl(makeApp(adapter), b);
    expect(url).toMatch(/^blob:cover\//);
    expect(makeBookMock).toHaveBeenCalledTimes(1);
    /* 不清的话数据里永远留着「自定义封面」+ 死路径，外部按它读图永久空白 */
    expect(b.meta.coverEdited).toBeUndefined();
    expect(b.meta.coverPath).toBeUndefined();
  });

  it('ensureCoverFromFoliate 对自定义封面的书直接跳过（R4：别用原书封面盖掉）', async () => {
    const adapter = new FakeAdapter();
    const getCover = vi.fn(async () => coverBlob());
    const out = await ensureCoverFromFoliate(makeApp(adapter), customBook(), { getCover });
    expect(out).toBeNull();
    expect(getCover).not.toHaveBeenCalled();
  });
});
