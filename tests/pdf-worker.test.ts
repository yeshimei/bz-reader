import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildInlineWorkerScript,
  buildWorkerScript,
  canUseRealWorker,
  createPdfWorker,
  installFakePdfWorker,
} from '../src/engine/pdf/pdf-worker';

describe('PDF Worker 装配', () => {
  const env = { Worker: function FakeWorker() {}, Blob, createObjectURL: () => 'blob:x', isMobile: false };

  afterEach(() => {
    vi.unstubAllGlobals();
    delete (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker;
  });

  it('canUseRealWorker：桌面端有 Worker/Blob/createObjectURL 才用真 Worker', () => {
    expect(canUseRealWorker(env)).toBe(true);
    expect(canUseRealWorker({ ...env, isMobile: true })).toBe(false);
    expect(canUseRealWorker({ ...env, Worker: undefined })).toBe(false);
    /* undefined 回退全局；把全局 Blob 拿掉才算缺能力 */
    expect(canUseRealWorker({ ...env, Blob: undefined })).toBe(true);
    vi.stubGlobal('Blob', undefined);
    expect(canUseRealWorker({ ...env, Blob: undefined })).toBe(false);
    vi.unstubAllGlobals();
    const RealURL = globalThis.URL;
    vi.stubGlobal('URL', { ...RealURL, createObjectURL: undefined });
    expect(canUseRealWorker({ ...env, createObjectURL: undefined })).toBe(false);
    expect(canUseRealWorker({ ...env, createObjectURL: undefined })).toBe(false);
  });

  it('canUseRealWorker：缺省读 globalThis 与 Platform（jsdom 有 Worker 时视为桌面可真建）', () => {
    vi.stubGlobal('Worker', function FakeWorker() {});
    expect(canUseRealWorker({ isMobile: false })).toBe(true);
    expect(canUseRealWorker({ isMobile: true })).toBe(false);
  });

  it('buildWorkerScript：补齐脚本前置在 worker 源码之前', () => {
    const script = buildWorkerScript('/*poly*/', '/*worker*/');
    expect(script).toBe('/*poly*/\n/*worker*/');
    /* 默认参数：拿真实 worker 源码，结果非空且含补齐脚本 */
    const real = buildWorkerScript();
    expect(real.length).toBeGreaterThan(1000);
    expect(real).toContain('pdfjsWorker');
  });

  it('createPdfWorker：构造成功时返回 host，terminate 幂等并销毁 worker 与 blob URL', () => {
    const port = { terminate: vi.fn(), postMessage: vi.fn() };
    vi.stubGlobal('Worker', vi.fn(function FakeWorker() { return port; }));
    const revoke = vi.fn();
    vi.stubGlobal('URL', { ...URL, createObjectURL: () => 'blob:test', revokeObjectURL: revoke });
    const destroy = vi.fn();
    let passedPort: unknown = null;
    class FakePDFWorker {
      constructor(opts: { port: unknown }) { passedPort = opts.port; }
      destroy = destroy;
    }
    const host = createPdfWorker({ PDFWorker: FakePDFWorker }, { isMobile: false });
    expect(host).toBeTruthy();
    expect(passedPort).toBe(port);
    host!.terminate();
    host!.terminate();
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(port.terminate).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledWith('blob:test');
  });

  it('createPdfWorker：库没有 PDFWorker / 移动端 / 构造抛错时返回 null（回退假 Worker）', () => {
    expect(canUseRealWorker(env)).toBe(true);
    expect(createPdfWorker({}, { isMobile: false })).toBeNull();
    expect(createPdfWorker(null, { isMobile: false })).toBeNull();

    const port = { terminate: vi.fn() };
    vi.stubGlobal('Worker', vi.fn(function FakeWorker() { return port; }));
    class Boom {
      constructor() { throw new Error('no worker'); }
    }
    expect(createPdfWorker({ PDFWorker: Boom }, { isMobile: false })).toBeNull();
    expect(port.terminate).toHaveBeenCalled();
  });

  it('installFakePdfWorker：把 worker 模块挂到 globalThis.pdfjsWorker', async () => {
    const mod = { WorkerMessageHandler: {} };
    const loader = vi.fn(async () => mod);
    await installFakePdfWorker(loader);
    expect(loader).toHaveBeenCalledTimes(1);
    expect((globalThis as { pdfjsWorker?: unknown }).pdfjsWorker).toBe(mod);
  });

  it('buildInlineWorkerScript：去掉 export、替换 import.meta 后可作普通脚本执行', () => {
    const script = buildInlineWorkerScript(
      'const base = import.meta.url; globalThis.pdfjsWorker = { WorkerMessageHandler: { base } }; export { WorkerMessageHandler };',
      'app://obsidian.md/index.html',
    );
    expect(script).not.toContain('export {');
    expect(script).not.toContain('import.meta');
    const sandbox: Record<string, unknown> = { console, setTimeout, clearTimeout };
    sandbox.window = sandbox;
    runInNewContext(script, sandbox);
    const mod = sandbox.pdfjsWorker as { WorkerMessageHandler?: { base?: string } };
    expect(mod.WorkerMessageHandler?.base).toBe('app://obsidian.md/index.html');
  });

  it('buildInlineWorkerScript：真实的 pdf.worker 源码执行后能拿到 WorkerMessageHandler', () => {
    const script = buildInlineWorkerScript(undefined, 'app://obsidian.md/index.html');
    const sandbox: Record<string, unknown> = {
      console,
      setTimeout,
      clearTimeout,
      URL,
      Blob,
      TextDecoder,
      TextEncoder,
      WebAssembly,
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    runInNewContext(script, sandbox);
    const mod = sandbox.pdfjsWorker as { WorkerMessageHandler?: unknown };
    expect(typeof mod?.WorkerMessageHandler).toBe('function');
  });

  it('假 Worker 不再二次打包 pdf.worker.min.mjs（main.js 只保留一份内联源码）', () => {
    const raw = readFileSync(new URL('../src/engine/pdf/pdf-worker.ts', import.meta.url), 'utf8');
    const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(src.match(/pdf\.worker\.min\.mjs\?raw/g)).toHaveLength(1);
    expect(src).not.toMatch(/import\(\s*['"]pdfjs-dist\/build\/pdf\.worker\.min\.mjs['"]\s*\)/);
  });
});