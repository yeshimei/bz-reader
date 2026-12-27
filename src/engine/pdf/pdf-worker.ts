/* ============================================================
 * bz-reader · PDF Worker 装配（engine/pdf/pdf-worker.ts）
 *
 * 两种 Worker：
 *  · 真 Worker（桌面端默认）：把 `pdf.worker.min.mjs` 源码作为文本内联进
 *    main.js，运行时拼上现代内建 API 补齐脚本，用 blob URL 建模块 Worker。
 *    解码在独立线程跑，滚动时主线程不再被单页 1 秒多的解码冻住。
 *  · 假 Worker（移动端 / 建不起来 / 测试环境）：把 worker 模块挂到
 *    `globalThis.pdfjsWorker`，pdf.js 会在主线程跑它（老路径，最稳）。
 *
 * 为什么不用 `?url` 或外部文件：社区商店安装只下发 main.js / manifest /
 * styles.css，额外脚本不会被下载；Obsidian 移动端 CSP 也不认外部 Worker。
 *
 * blob Worker 里的两个坑（真机实测）：
 *  · Worker 的 `location` 是 `blob:app://obsidian.md/<uuid>`，相对路径 fetch
 *    会直接 `Failed to parse URL`——资源 URL 要由调用方绝对化（见 load-options）。
 *  · 旧 Electron 缺 Map.getOrInsert* / Promise.try / Uint8Array 编解码，
 *    主线程补了 Worker 里没有，所以把同一份自包含补齐脚本前置到 Worker 源码。
 * ============================================================ */

import { Platform } from 'obsidian';
import { pdfWorkerPolyfillSource } from './pdfjs';
import workerSource from 'pdfjs-dist/build/pdf.worker.min.mjs?raw';

/** 交给 pdf.js `getDocument({ worker })` 的 PDFWorker 实例最小面 */
export interface PdfWorkerHost {
  worker: unknown;
  /** 终止 Worker 线程并释放 blob URL；幂等 */
  terminate: () => void;
}

/** 能创建真 Worker 所需的环境能力（抽成参数便于单测） */
export interface RealWorkerEnv {
  Worker?: unknown;
  Blob?: unknown;
  createObjectURL?: unknown;
  isMobile?: boolean;
}

/**
 * 当前环境能不能建真 Worker。
 *
 * 移动端（iOS WKWebView / Android WebView）历史上 CSP 不认 blob Worker，保持
 * 走假 Worker；桌面端 Electron 39 已真机验证可用。
 */
export function canUseRealWorker(env: RealWorkerEnv = {}): boolean {
  const WorkerCtor = env.Worker ?? (window as { Worker?: unknown }).Worker;
  const BlobCtor = env.Blob ?? (window as { Blob?: unknown }).Blob;
  const createObjectURL =
    env.createObjectURL ?? (window.URL as { createObjectURL?: unknown } | undefined)?.createObjectURL;
  const isMobile = env.isMobile ?? Platform.isMobile;
  if (isMobile) return false;
  return (
    typeof WorkerCtor === 'function' &&
    typeof BlobCtor === 'function' &&
    typeof createObjectURL === 'function'
  );
}

/** 真 Worker 实际执行的脚本：补齐脚本 + pdf.worker 源码（纯函数） */
export function buildWorkerScript(
  polyfillSource: string = pdfWorkerPolyfillSource(),
  source: string = workerSource,
): string {
  return `${polyfillSource}\n${source}`;
}

/** pdf.js 库的最小面：只取建 Worker 要用的构造器 */
interface PdfjsWorkerLib {
  PDFWorker?: new (options: { port: Worker }) => unknown;
}

/**
 * 建一个绑定到 pdf.js 的真 Worker。建不起来（不支持 / 构造异常）返回 null，
 * 由调用方退回假 Worker。
 */
export function createPdfWorker(lib: unknown, env: RealWorkerEnv = {}): PdfWorkerHost | null {
  if (!canUseRealWorker(env)) return null;
  const PdfWorkerCtor = (lib as PdfjsWorkerLib | null | undefined)?.PDFWorker;
  if (typeof PdfWorkerCtor !== 'function') return null;
  let url: string | null = null;
  let port: Worker | null = null;
  let destroyWorker: (() => unknown) | null = null;
  /** 释放三样东西（pdf.js worker / 线程 / blob URL），各步独立容错、可重复调用 */
  const release = (): void => {
    if (destroyWorker) {
      const destroy = destroyWorker;
      destroyWorker = null;
      try {
        destroy();
      } catch {
        /* 已经销毁过就算了 */
      }
    }
    if (port) {
      const thread = port;
      port = null;
      try {
        thread.terminate();
      } catch {
        /* 线程已经不在 */
      }
    }
    if (url) {
      const blobUrl = url;
      url = null;
      try {
        URL.revokeObjectURL(blobUrl);
      } catch {
        /* 忽略 */
      }
    }
  };
  try {
    const blob = new Blob([buildWorkerScript()], { type: 'text/javascript' });
    url = URL.createObjectURL(blob);
    port = new Worker(url, { type: 'module' });
    const pdfWorker = new PdfWorkerCtor({ port });
    destroyWorker = () => (pdfWorker as { destroy?: () => unknown })?.destroy?.();
    let done = false;
    return {
      worker: pdfWorker,
      terminate: () => {
        if (done) return;
        done = true;
        release();
      },
    };
  } catch {
    release();
    return null;
  }
}

/** 假 Worker 模块加载器（测试可替换） */
export type FakeWorkerLoader = () => Promise<unknown>;

const defaultFakeWorkerLoader: FakeWorkerLoader = () =>
  import('pdfjs-dist/build/pdf.worker.min.mjs');

/**
 * 安装假 Worker：把 worker 模块挂到 `globalThis.pdfjsWorker`。
 * pdf.js 的 `PDFWorker.#mainThreadWorkerMessageHandler` 会读它，于是解析在
 * 主线程跑。仅在不支持真 Worker 时调用；同一份模块幂等覆盖无害。
 */
export async function installFakePdfWorker(
  loader: FakeWorkerLoader = defaultFakeWorkerLoader,
): Promise<void> {
  const mod = await loader();
  (window as { pdfjsWorker?: unknown }).pdfjsWorker = mod;
}