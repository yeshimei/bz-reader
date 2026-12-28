import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_DATA_DIR, dataDirOf, setDataDir } from '../src/core/plugin-path';
import { localOcrDir } from '../src/data/local-ocr';
import { FakeAdapter } from './helpers/fake-adapter';
import { makeApp, makePlugin, testBook } from './helpers/plugin-harness';

/** 有一个文件读失败，用来模拟「复制中途断掉」 */
class FlakyAdapter extends FakeAdapter {
  failRead = '';

  async readBinary(path: string): Promise<ArrayBuffer> {
    if (path === this.failRead) throw new Error('read failed');
    return super.readBinary(path);
  }
}

describe('换数据目录（A-22）', () => {
  it('复制有文件失败时清掉目标目录的半份副本，别把下一次迁移挡住', async () => {
    const adapter = new FlakyAdapter();
    setDataDir(DEFAULT_DATA_DIR);
    await adapter.write(
      `${DEFAULT_DATA_DIR}/bz-reader.json`,
      JSON.stringify({ version: 1, books: [testBook('a')] }),
    );
    await adapter.write(`${DEFAULT_DATA_DIR}/covers/a.jpg`, 'image');
    adapter.failRead = `${DEFAULT_DATA_DIR}/covers/a.jpg`;

    const app = makeApp({ adapter });
    const plugin = makePlugin(app);
    plugin.repo = {
      all: () => plugin.store.get().books,
      byId: (id: string) =>
        (plugin.store.get().books as Array<{ id: string }>).find((b) => b.id === id) ?? null,
    };
    plugin.store.get().books = [testBook('a')];

    const res = await plugin.migrateDataDir('新目录');

    expect(res.ok).toBe(false);
    expect(res.message).toContain('没复制成功');
    expect([...adapter.files.keys()].some((p) => p.startsWith('新目录/'))).toBe(false);
    expect([...adapter.dirs].some((d) => d === '新目录' || d.startsWith('新目录/'))).toBe(false);
    expect(dataDirOf()).toBe(DEFAULT_DATA_DIR);
    expect(plugin.store.load).not.toHaveBeenCalled();
  });

  it('复制成功才切指针并删旧目录', async () => {
    const adapter = new FakeAdapter();
    setDataDir(DEFAULT_DATA_DIR);
    await adapter.write(
      `${DEFAULT_DATA_DIR}/bz-reader.json`,
      JSON.stringify({ version: 1, books: [testBook('a')] }),
    );
    const app = makeApp({ adapter });
    const plugin = makePlugin(app);
    plugin.store.get().books = [testBook('a')];

    const res = await plugin.migrateDataDir('新目录');

    expect(res.ok).toBe(true);
    expect(dataDirOf()).toBe('新目录');
    expect(plugin.cfg.dataDir).toBe('新目录');
    expect(adapter.files.has(`${DEFAULT_DATA_DIR}/bz-reader.json`)).toBe(false);
  });

  /**
   * A5：原书封面缓存写在旧数据目录的 `covers/` 里，迁移完 `meta.coverPath`
   * 就是死路径——书架自己能重解，外部（bz 书库）拿它当图片读是永久空白，
   * 所以这些路径要清掉。
   *
   * 2026-11-30 review R5：用户上传的自定义封面文件也随目录搬走了，
   * 路径要跟着改成新目录的，不能一起清掉（清掉 = 用户上传的封面凭空消失，
   * 而 coverEdited 标记还在，界面来源错乱）。
   */
  it('迁移成功后清掉原书封面缓存路径，并落盘', async () => {
    const adapter = new FakeAdapter();
    setDataDir(DEFAULT_DATA_DIR);
    const b = testBook('a');
    b.meta.coverPath = `${DEFAULT_DATA_DIR}/covers/a-10.jpg`;
    await adapter.write(
      `${DEFAULT_DATA_DIR}/bz-reader.json`,
      JSON.stringify({ version: 1, books: [b] }),
    );
    await adapter.write(`${DEFAULT_DATA_DIR}/covers/a-10.jpg`, 'image');

    const app = makeApp({ adapter });
    const plugin = makePlugin(app);
    plugin.store.get().books = [b];

    const res = await plugin.migrateDataDir('新目录');
    expect(res.ok).toBe(true);
    /* 迁移完 load() 会把新目录那份读回来（那里也带着旧路径），迁移流程
       必须在 load 之后清一遍，否则这次清完下次启动又被读回来。 */
    expect(plugin.store.get().books.every((x: any) => !x.meta.coverPath)).toBe(true);
    expect(plugin.store.touch).toHaveBeenCalled();
  });

  it('自定义封面迁移后路径改到新目录、标记保留（R5）', async () => {
    const adapter = new FakeAdapter();
    setDataDir(DEFAULT_DATA_DIR);
    const plain = testBook('a') as any;
    plain.meta.coverPath = `${DEFAULT_DATA_DIR}/covers/a-10.jpg`;
    const custom = testBook('b') as any;
    custom.meta.coverEdited = true;
    custom.meta.coverPath = `${DEFAULT_DATA_DIR}/covers/custom-b.png`;
    await adapter.write(
      `${DEFAULT_DATA_DIR}/bz-reader.json`,
      JSON.stringify({ version: 1, books: [plain, custom] }),
    );
    await adapter.write(`${DEFAULT_DATA_DIR}/covers/a-10.jpg`, 'image');
    await adapter.write(`${DEFAULT_DATA_DIR}/covers/custom-b.png`, 'image');

    const app = makeApp({ adapter });
    const plugin = makePlugin(app);
    plugin.store.get().books = [plain, custom];
    /* 真实插件的 load 会读新目录的 JSON；测试桩默认不读盘，这里补上 */
    plugin.store.load = vi.fn(async () => JSON.parse(await adapter.read('新目录/bz-reader.json')));

    const res = await plugin.migrateDataDir('新目录');
    expect(res.ok).toBe(true);
    const books = plugin.store.get().books as any[];
    const a = books.find((x) => x.id === 'a')!;
    const b = books.find((x) => x.id === 'b')!;
    expect(a.meta.coverPath).toBeUndefined();
    expect(b.meta.coverPath).toBe('新目录/covers/custom-b.png');
    expect(b.meta.coverEdited).toBe(true);
    /* 文件本身也跟着复制过去了，路径与文件对得上 */
    expect(adapter.files.has('新目录/covers/custom-b.png')).toBe(true);
  });

  it('本地 OCR 引擎跟着数据根一起搬，下载路径继续跟随设置里的数据目录', async () => {
    /* FakeAdapter 只会改单个文件的名字；真实适配器的 rename 对目录整棵生效 */
    class FolderAdapter extends FakeAdapter {
      async rename(from: string, to: string): Promise<void> {
        const prefix = `${from}/`;
        const entries = [...this.files.entries()].filter(([p]) => p.startsWith(prefix));
        if (!entries.length) return super.rename(from, to);
        for (const [p, v] of entries) {
          this.files.delete(p);
          this.files.set(`${to}/${p.slice(prefix.length)}`, v);
        }
        this.dirs.delete(from);
        this.dirs.add(to);
      }
    }
    const adapter = new FolderAdapter();
    setDataDir(DEFAULT_DATA_DIR);
    await adapter.write(
      `${DEFAULT_DATA_DIR}/bz-reader.json`,
      JSON.stringify({ version: 1, books: [] }),
    );
    await adapter.write('bz-reader/ocr-engine/ort-wasm-simd.wasm', 'wasm');
    adapter.dirs.add('bz-reader/ocr-engine');

    const app = makeApp({ adapter });
    const plugin = makePlugin(app);

    const res = await plugin.migrateDataDir('新目录');
    expect(res.ok).toBe(true);
    expect(adapter.files.has('新目录/ocr-engine/ort-wasm-simd.wasm')).toBe(true);
    expect(localOcrDir()).toBe('新目录/ocr-engine');
  });
});
