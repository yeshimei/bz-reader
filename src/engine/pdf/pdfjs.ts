/* ============================================================
 * bz-reader · pdf.js 懒加载门面（engine/pdf/pdfjs.ts）
 *
 * 为什么不在模块顶层 `import 'pdfjs-dist/build/pdf.mjs'`：
 *   · 它 800KB 未压缩，顶层执行要定义几十个类；EPUB 用户不该为 PDF 付这笔启动钱；
 *   · 它默认拉起 Web Worker，而 Obsidian 移动端（WKWebView）的 CSP 不认
 *     blob: / data: 脚本，worker 建不起来就是白屏。
 *
 * 所以这里只负责加载 pdf.mjs 与补齐它要的现代内建 API；Worker 怎么来交给
 * pdf-worker.ts：
 *   · 桌面端建真 Worker（解码在独立线程，滚动不再被单页 1 秒多的解码冻住）；
 *   · 移动端 / 建不起来 / 测试环境退回主线程「假 Worker」——把 worker 模块挂到
 *     `globalThis.pdfjsWorker`，由 pdf.js 的 `#mainThreadWorkerMessageHandler` 接手。
 *
 * 注意：不再在加载时就把 worker 挂到 `window.pdfjsWorker`——那是全局污染，
 * 会把 Obsidian 内置 PDF 阅读器也带成 0/0 白屏（2026-12 真机踩过）。
 * ============================================================ */

import type * as PdfjsDist from 'pdfjs-dist';

type PdfjsModule = typeof PdfjsDist;

let loaded: Promise<PdfjsModule> | null = null;

/** iOS 17.4 以下没有 Promise.withResolvers；pdf.js 5.x 用它建内部能力对象 */
export function installPromiseWithResolvers(): void {
  const proto = Promise as unknown as {
    withResolvers?: <T>() => {
      promise: Promise<T>;
      resolve: (value: T | PromiseLike<T>) => void;
      reject: (reason?: unknown) => void;
    };
  };
  if (typeof proto.withResolvers === 'function') return;
  proto.withResolvers = function withResolvers<T>() {
    let resolve!: (value: T | PromiseLike<T>) => void;
    let reject!: (reason?: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
}

/**
 * pdf.js 5.5 用了一批「Chrome 130+ 才有」的内建 API。Obsidian 1.8.x 的
 * Electron 内核比它旧，缺任何一个都会在 render 中途抛
 * `x is not a function`（真机报错：`getOrInsertComputed is not a function`），
 * 表现是整页白屏。
 *
 * 这里按 TC39 proposal 的语义补齐，全部幂等：已有就跳过。
 *
 * **必须自包含**（不引用外部函数/变量）：Worker 脚本会把这个函数
 * `toString()` 之后拼在 pdf.worker 源码前面，让真 Worker 里也有同一套补齐。
 * 不要在这里调用 installPromiseWithResolvers 或别的模块函数。
 */
export function installModernBuiltins(): void {
  const promiseCtor = Promise as unknown as {
    withResolvers?: <T>() => {
      promise: Promise<T>;
      resolve: (value: T | PromiseLike<T>) => void;
      reject: (reason?: unknown) => void;
    };
    try?: (fn: (...args: unknown[]) => unknown, ...args: unknown[]) => Promise<unknown>;
  };

  /* Promise.withResolvers（iOS 17.4 以下 / Chrome 119 以下） */
  if (typeof promiseCtor.withResolvers !== 'function') {
    promiseCtor.withResolvers = function withResolvers<T>() {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };
  }

  /* Map.prototype.getOrInsert / getOrInsertComputed（Chrome 133）
     注意两者语义不同：前者第二个参数是「值」，后者是「回调」。 */
  const mapProto = Map.prototype as unknown as {
    getOrInsert?: (key: unknown, value: unknown) => unknown;
    getOrInsertComputed?: (key: unknown, compute: (key: unknown) => unknown) => unknown;
  };
  if (typeof mapProto.getOrInsert !== 'function') {
    mapProto.getOrInsert = function getOrInsert(
      this: Map<unknown, unknown>,
      key: unknown,
      value: unknown,
    ): unknown {
      if (this.has(key)) return this.get(key);
      this.set(key, value);
      return value;
    };
  }
  if (typeof mapProto.getOrInsertComputed !== 'function') {
    mapProto.getOrInsertComputed = function getOrInsertComputed(
      this: Map<unknown, unknown>,
      key: unknown,
      compute: (key: unknown) => unknown,
    ): unknown {
      if (this.has(key)) return this.get(key);
      const value = compute(key);
      this.set(key, value);
      return value;
    };
  }

  /* Promise.try（Chrome 128）：同步异常要转成 rejection */
  if (typeof promiseCtor.try !== 'function') {
    promiseCtor.try = function promTry(fn: (...args: unknown[]) => unknown, ...args: unknown[]) {
      return new Promise((resolve) => resolve(fn(...args)));
    };
  }

  /* Uint8Array 的 base64 / hex 编解码（Chrome 130）。pdf.js 在图像与
     ID 序列化里用；不补的话会在某些页才炸，更难查。 */
  const u8Proto = Uint8Array.prototype as unknown as {
    toBase64?: () => string;
    toHex?: () => string;
  };
  if (typeof u8Proto.toHex !== 'function') {
    u8Proto.toHex = function toHex(this: Uint8Array): string {
      let out = '';
      for (const byte of this) out += byte.toString(16).padStart(2, '0');
      return out;
    };
  }
  if (typeof u8Proto.toBase64 !== 'function') {
    u8Proto.toBase64 = function toBase64(this: Uint8Array): string {
      /* 一次 fromCharCode 太多参数会爆栈，按 32K 分块 */
      let binary = '';
      const chunk = 0x8000;
      for (let i = 0; i < this.length; i += chunk) {
        binary += String.fromCharCode(...this.subarray(i, i + chunk));
      }
      return btoa(binary);
    };
  }
  const u8Ctor = Uint8Array as unknown as { fromBase64?: (value: string) => Uint8Array };
  if (typeof u8Ctor.fromBase64 !== 'function') {
    u8Ctor.fromBase64 = function fromBase64(value: string): Uint8Array {
      const binary = atob(value);
      const out = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
      return out;
    };
  }
}

/**
 * 拼在 Worker 源码前面的补齐脚本（自包含 IIFE）。
 * 注意：`installModernBuiltins` 在打包压缩后，`toString()` 仍是合法自包含源码
 * （只引用全局对象），但前提是它不依赖任何外部标识符。
 */
export function pdfWorkerPolyfillSource(): string {
  return `(${installModernBuiltins.toString()})();\n`;
}

/**
 * 第一次调用时才真正加载 pdf.mjs。
 * 只加载库，不再顺手把 worker 挂到 window 上——假 Worker 的安装交给
 * pdf-worker.ts 的 installFakePdfWorker，按需进行。
 * 失败不缓存（网络/模块损坏之后重试还有机会）。
 */
export function loadPdfjs(): Promise<PdfjsModule> {
  installModernBuiltins();
  if (!loaded) {
    loaded = (async () => {
      const lib = (await import('pdfjs-dist/build/pdf.mjs')) as unknown as PdfjsModule;
      return lib;
    })().catch((err: unknown) => {
      loaded = null;
      throw err;
    });
  }
  return loaded;
}