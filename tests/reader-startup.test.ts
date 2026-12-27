import { describe, expect, it, vi } from 'vitest';
import { PRO_FORMATS, registrableBookFormats } from '../src/data/book-repo';
import { VIEW_TYPE_READER } from '../src/view/reader-view';
import { FakeAdapter } from './helpers/fake-adapter';
import { makeApp, makePlugin } from './helpers/plugin-harness';

function registryWithTaken(taken: string[] = []): { isExtensionRegistered: (ext: string) => boolean } {
  const set = new Set(taken);
  return { isExtensionRegistered: (ext: string) => set.has(ext) };
}

describe('bz-reader 启动 · 书籍格式批量注册', () => {
  it('跳过 txt / base 与已被占用的格式，其余保持原顺序', () => {
    const picked = registrableBookFormats(PRO_FORMATS, (fmt) => fmt === 'pdf');
    expect(picked).toEqual(['epub', 'mobi', 'azw3', 'fb2', 'cbz']);
  });

  it('已被占用的格式会被滤掉；没人占用时 ALL 可注册格式都在', () => {
    expect(registrableBookFormats(PRO_FORMATS, () => false)).toEqual([
      'epub',
      'mobi',
      'azw3',
      'fb2',
      'cbz',
      'pdf',
    ]);
  });

  it('只调一次 registerExtensions：没被占用的格式一次性交给宿主', () => {
    const app = makeApp({ adapter: new FakeAdapter() });
    (app as unknown as Record<string, unknown>).viewRegistry = registryWithTaken(['pdf']);
    const plugin = makePlugin(app);
    const registerExtensions = vi.fn();
    plugin.registerExtensions = registerExtensions;
    (plugin as unknown as { registerBookFileExtensions(): void }).registerBookFileExtensions();

    expect(registerExtensions).toHaveBeenCalledTimes(1);
    expect(registerExtensions.mock.calls[0]?.[0]).toEqual(['epub', 'mobi', 'azw3', 'fb2', 'cbz']);
    expect(registerExtensions.mock.calls[0]?.[1]).toBe(VIEW_TYPE_READER);
  });

  it('宿主注册表问不到（老版本 / 测试桩）时按原样一次注册全部可注册格式', () => {
    const app = makeApp({ adapter: new FakeAdapter() });
    const plugin = makePlugin(app);
    const registerExtensions = vi.fn();
    plugin.registerExtensions = registerExtensions;
    (plugin as unknown as { registerBookFileExtensions(): void }).registerBookFileExtensions();

    expect(registerExtensions).toHaveBeenCalledTimes(1);
    expect(registerExtensions.mock.calls[0]?.[0]).toEqual(['epub', 'mobi', 'azw3', 'fb2', 'cbz', 'pdf']);
  });

  it('所有格式都已被占用时不调用 registerExtensions', () => {
    const app = makeApp({ adapter: new FakeAdapter() });
    (app as unknown as Record<string, unknown>).viewRegistry = registryWithTaken([
      'epub',
      'mobi',
      'azw3',
      'fb2',
      'cbz',
      'pdf',
    ]);
    const plugin = makePlugin(app);
    const registerExtensions = vi.fn();
    plugin.registerExtensions = registerExtensions;
    (plugin as unknown as { registerBookFileExtensions(): void }).registerBookFileExtensions();

    expect(registerExtensions).not.toHaveBeenCalled();
  });

  it('批量注册被拒（问完到注册之间被抢）时退回逐个注册：冲突的跳过，其余照常登记', () => {
    const app = makeApp({ adapter: new FakeAdapter() });
    (app as unknown as Record<string, unknown>).viewRegistry = registryWithTaken();
    const plugin = makePlugin(app);
    const landed = new Set<string>();
    const registerExtensions = vi.fn((exts: string[]) => {
      if (exts.length > 1) throw new Error('batch rejected');
      if (exts[0] === 'mobi') throw new Error('already registered');
      landed.add(exts[0] ?? '');
    });
    plugin.registerExtensions = registerExtensions;
    (plugin as unknown as { registerBookFileExtensions(): void }).registerBookFileExtensions();

    expect(registerExtensions).toHaveBeenCalledTimes(7);
    expect([...landed]).toEqual(['epub', 'azw3', 'fb2', 'cbz', 'pdf']);
  });

  it('问宿主注册表时抛错不挡注册，当成没被占用', () => {
    const app = makeApp({ adapter: new FakeAdapter() });
    (app as unknown as Record<string, unknown>).viewRegistry = {
      isExtensionRegistered: () => {
        throw new Error('boom');
      },
    };
    const plugin = makePlugin(app);
    const registerExtensions = vi.fn();
    plugin.registerExtensions = registerExtensions;
    (plugin as unknown as { registerBookFileExtensions(): void }).registerBookFileExtensions();

    expect(registerExtensions).toHaveBeenCalledTimes(1);
    expect(registerExtensions.mock.calls[0]?.[0]).toEqual(['epub', 'mobi', 'azw3', 'fb2', 'cbz', 'pdf']);
  });
});