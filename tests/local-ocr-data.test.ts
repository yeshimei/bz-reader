/* ============================================================
 * bz-reader · 本地 OCR 数据层（tests/local-ocr-data.test.ts）
 *
 * 钉住：0 字节文件不算就绪；文件未变时 readLocalOcrPack 复用同一份
 * 对象（引擎层据此缓存 ONNX 会话）；文件指纹变化后重新读盘。
 * ============================================================ */
import { afterEach, describe, expect, it } from 'vitest';
import {
  LOCAL_OCR_FILES,
  localOcrDir,
  localOcrStatus,
  readLocalOcrPack,
  resetLocalOcrCacheForTest,
} from '../src/data/local-ocr';

type FakeFile = { size: number; mtime: number; data: Uint8Array };

function fakeApp(files: Map<string, FakeFile>) {
  const adapter = {
    exists: async (path: string) => files.has(path),
    stat: async (path: string) => {
      const file = files.get(path);
      if (!file) throw new Error('missing');
      return { size: file.size, mtime: file.mtime, ctime: file.mtime, type: 'file' };
    },
    readBinary: async (path: string) => {
      const file = files.get(path);
      if (!file) throw new Error('missing');
      return file.data.slice().buffer as ArrayBuffer;
    },
    writeBinary: async (path: string, data: ArrayBuffer) => {
      const bytes = new Uint8Array(data);
      files.set(path, { size: bytes.byteLength, mtime: Date.now(), data: bytes });
    },
    remove: async (path: string) => {
      files.delete(path);
    },
    rename: async (from: string, to: string) => {
      const file = files.get(from);
      if (!file) throw new Error('missing');
      files.set(to, file);
      files.delete(from);
    },
    mkdir: async () => undefined,
  };
  return { vault: { adapter } } as unknown as Parameters<typeof localOcrStatus>[0];
}

function completeFiles(): Map<string, FakeFile> {
  const dir = localOcrDir();
  const files = new Map<string, FakeFile>();
  for (const file of LOCAL_OCR_FILES) {
    files.set(`${dir}/${file.name}`, { size: file.bytes, mtime: 100, data: new Uint8Array([1, 2, 3]) });
  }
  return files;
}

afterEach(() => {
  resetLocalOcrCacheForTest();
});

describe('localOcrStatus：文件完整性判定', () => {
  it('四个文件大小都正确才算就绪', async () => {
    const app = fakeApp(completeFiles());
    const status = await localOcrStatus(app);
    expect(status.installed).toBe(true);
    expect(status.missing).toEqual([]);
  });

  it('0 字节文件不算就绪，哪怕文件确实存在', async () => {
    const files = completeFiles();
    const first = LOCAL_OCR_FILES[0];
    const path = `${localOcrDir()}/${first.name}`;
    files.set(path, { ...files.get(path)!, size: 0, data: new Uint8Array(0) });
    const status = await localOcrStatus(fakeApp(files));
    expect(status.installed).toBe(false);
    expect(status.missing).toContain(first.name);
  });
});

describe('readLocalOcrPack：包缓存', () => {
  it('文件没变时复用同一份对象', async () => {
    const app = fakeApp(completeFiles());
    const first = await readLocalOcrPack(app);
    const second = await readLocalOcrPack(app);
    expect(first).not.toBeNull();
    expect(second).toBe(first);
  });

  it('文件 mtime 变化后重新读盘，让引擎层能发现换包', async () => {
    const files = completeFiles();
    const app = fakeApp(files);
    const first = await readLocalOcrPack(app);
    const path = `${localOcrDir()}/${LOCAL_OCR_FILES[0].name}`;
    files.set(path, { ...files.get(path)!, mtime: 200 });
    const next = await readLocalOcrPack(app);
    expect(next).not.toBeNull();
    expect(next).not.toBe(first);
  });

  it('缺文件时返回 null', async () => {
    const files = completeFiles();
    files.delete(`${localOcrDir()}/${LOCAL_OCR_FILES[0].name}`);
    expect(await readLocalOcrPack(fakeApp(files))).toBeNull();
  });
});