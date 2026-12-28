/* ============================================================
 * bz-reader · 本地 OCR 引擎文件（data/local-ocr.ts）
 *
 * 内置离线识别需要四个文件（约 26 MB）：
 *   · ort-wasm-simd.wasm          ONNX Runtime 的 WebAssembly 内核
 *   · ch_PP-OCRv4_det_infer.onnx  检测文字行（PaddleOCR v4）
 *   · ch_PP-OCRv4_rec_infer.onnx  识别每行文字（PaddleOCR v4）
 *   · ppocr_keys_v1.txt           识别字典
 *
 * 它们放在数据根下的 `ocr-engine/`（默认 `bz-reader/ocr-engine/`）：
 * 不写插件目录——重装插件会清空那里，而且社区审核只收三件套。
 * 设置页一键下载到这里；用户手动把同名文件拷进这个目录同样生效。
 * ============================================================ */

import type { App } from 'obsidian';
import { requestUrl } from 'obsidian';
import { rootSubdir } from '../core/plugin-path';

/** 与设置页展示、手动放置共用的目录名 */
export const LOCAL_OCR_SUBDIR = 'ocr-engine';

/* 下载源：cdn.jsdelivr.net 国内常被连接重置（ERR_CONNECTION_RESET），
   改走国内可达的镜像——
   · npmmirror：onnxruntime-web 直链最快，但 scoped 包（@gutenye/ocr-models）
     只放行整包 tgz，不开放单文件直链；
   · cdn.jsdmirror.com：jsDelivr 国内镜像，四个文件都有，整包下不来时兜底；
   · unpkg / fastly / 官方 cdn.jsdelivr 留给海外网络，按序备用。 */
const JSDELIVR = 'https://cdn.jsdelivr.net/npm';
const JSDELIVR_FASTLY = 'https://fastly.jsdelivr.net/npm';
const JSDMIRROR = 'https://cdn.jsdmirror.com/npm';
const UNPKG = 'https://unpkg.com';
const NPMMIRROR = 'https://registry.npmmirror.com';

/** @gutenye/ocr-models@1.4.2 整包 tgz（含 assets/ 下三个模型文件）；大小与 SHA-256 固定 */
export const OCR_MODELS_TGZ_URL = `${NPMMIRROR}/@gutenye/ocr-models/-/ocr-models-1.4.2.tgz`;
export const OCR_MODELS_TGZ_BYTES = 14_868_101;
export const OCR_MODELS_TGZ_SHA256 = '9b6666eae0b51936f186bcf4d581c403b63232c8d2d256308d2259dee3afd14e';

export interface LocalOcrFile {
  /** 存到 ocr-engine/ 下的文件名（手动放置也认这个名字） */
  name: string;
  /** 单文件下载源；按顺序尝试，一个不通自动换下一个 */
  urls: readonly string[];
  /** 整包 tgz 里的路径；有值时先试整包（一次下完三个模型文件），失败再用 urls */
  archivePath?: string;
  /** 字节数：下载后对不上视为坏文件 */
  bytes: number;
  /** SHA-256（小写十六进制）；运行时没有 crypto.subtle 时只能校验字节数 */
  sha256: string;
}

/**
 * 固定版本的模型文件。`@gutenye/ocr-models@1.4.2` 里就是 PaddleOCR v4 的
 * 三个资源（代码 MIT，模型 Apache-2.0），走镜像直接取，不需要自建托管。
 */
export const LOCAL_OCR_FILES: readonly LocalOcrFile[] = [
  {
    name: 'ort-wasm-simd.wasm',
    urls: [
      `${NPMMIRROR}/onnxruntime-web/1.16.3/files/dist/ort-wasm-simd.wasm`,
      `${JSDMIRROR}/onnxruntime-web@1.16.3/dist/ort-wasm-simd.wasm`,
      `${UNPKG}/onnxruntime-web@1.16.3/dist/ort-wasm-simd.wasm`,
      `${JSDELIVR_FASTLY}/onnxruntime-web@1.16.3/dist/ort-wasm-simd.wasm`,
      `${JSDELIVR}/onnxruntime-web@1.16.3/dist/ort-wasm-simd.wasm`,
    ],
    bytes: 10_912_730,
    sha256: '8a9ceb098c19f181c72c3beb9e00e718d3a1de139d11eb3e3589c5b557cdd78f',
  },
  {
    name: 'ch_PP-OCRv4_det_infer.onnx',
    urls: [
      `${JSDMIRROR}/@gutenye/ocr-models@1.4.2/assets/ch_PP-OCRv4_det_infer.onnx`,
      `${UNPKG}/@gutenye/ocr-models@1.4.2/assets/ch_PP-OCRv4_det_infer.onnx`,
      `${JSDELIVR_FASTLY}/@gutenye/ocr-models@1.4.2/assets/ch_PP-OCRv4_det_infer.onnx`,
      `${JSDELIVR}/@gutenye/ocr-models@1.4.2/assets/ch_PP-OCRv4_det_infer.onnx`,
    ],
    archivePath: 'package/assets/ch_PP-OCRv4_det_infer.onnx',
    bytes: 4_745_517,
    sha256: '30a86f5731181461d08021402766601e4302a9b9b9666be8aff402696339cdff',
  },
  {
    name: 'ch_PP-OCRv4_rec_infer.onnx',
    urls: [
      `${JSDMIRROR}/@gutenye/ocr-models@1.4.2/assets/ch_PP-OCRv4_rec_infer.onnx`,
      `${UNPKG}/@gutenye/ocr-models@1.4.2/assets/ch_PP-OCRv4_rec_infer.onnx`,
      `${JSDELIVR_FASTLY}/@gutenye/ocr-models@1.4.2/assets/ch_PP-OCRv4_rec_infer.onnx`,
      `${JSDELIVR}/@gutenye/ocr-models@1.4.2/assets/ch_PP-OCRv4_rec_infer.onnx`,
    ],
    archivePath: 'package/assets/ch_PP-OCRv4_rec_infer.onnx',
    bytes: 10_822_323,
    sha256: '06b3e6af6c59a1ba5d53790ed8c2e4b2de389870b6cf5a97f349f3412cb269c0',
  },
  {
    name: 'ppocr_keys_v1.txt',
    urls: [
      `${JSDMIRROR}/@gutenye/ocr-models@1.4.2/assets/ppocr_keys_v1.txt`,
      `${UNPKG}/@gutenye/ocr-models@1.4.2/assets/ppocr_keys_v1.txt`,
      `${JSDELIVR_FASTLY}/@gutenye/ocr-models@1.4.2/assets/ppocr_keys_v1.txt`,
      `${JSDELIVR}/@gutenye/ocr-models@1.4.2/assets/ppocr_keys_v1.txt`,
    ],
    archivePath: 'package/assets/ppocr_keys_v1.txt',
    bytes: 26_249,
    sha256: '28b2362ad4ab2dc38769aa72feb535e3a9ddb3fd2a7585a05920e6393b1dc7f7',
  },
];

/** 内置引擎的全部文件字节（读盘后交给 engine/pdf/local-ocr） */
export interface LocalOcrPack {
  wasm: Uint8Array;
  det: Uint8Array;
  rec: Uint8Array;
  keys: string;
}

export interface LocalOcrStatus {
  installed: boolean;
  missing: string[];
  dir: string;
  bytes: number;
  checkedAt: number;
}

export interface LocalOcrDownloadOptions {
  signal?: AbortSignal;
  onProgress?: (info: LocalOcrProgress) => void;
}

export interface LocalOcrProgress {
  phase: 'downloading' | 'verifying' | 'done';
  file: string;
  index: number;
  total: number;
  loaded: number;
  bytes: number;
  percent: number;
}

export interface LocalOcrJob {
  phase: 'idle' | 'downloading' | 'verifying' | 'done' | 'error' | 'cancelled';
  percent: number;
  message: string;
}

/* ─────────── Umi-OCR（Windows 桌面一键下载） ─────────── */

export const UMI_OCR_SUBDIR = 'umi-ocr';
/** 升级 Umi-OCR 只改这三行：版本号一处，文件名与 URL 跟着推 */
const UMI_OCR_VERSION = '2.1.5';
export const UMI_OCR_EXE = `Umi-OCR_Rapid_v${UMI_OCR_VERSION}.7z.exe`;
export const UMI_OCR_URL = `https://github.com/hiroi-sora/Umi-OCR/releases/download/v${UMI_OCR_VERSION}/${UMI_OCR_EXE}`;
/** Rapid 版的发布包大小（GitHub Release 实测） */
export const UMI_OCR_BYTES = 103_369_422;

export function localOcrDir(): string {
  return rootSubdir(LOCAL_OCR_SUBDIR);
}

export function localOcrPath(name: string): string {
  return `${localOcrDir()}/${name}`;
}

export function umiOcrDir(): string {
  return rootSubdir(UMI_OCR_SUBDIR);
}

export function umiOcrPath(): string {
  return `${umiOcrDir()}/${UMI_OCR_EXE}`;
}

/* ─────────── 状态缓存（设置页同步读取） ─────────── */

let cached: LocalOcrStatus | null = null;
let refreshing: Promise<boolean> | null = null;
let job: LocalOcrJob = { phase: 'idle', percent: 0, message: '' };
let abort: AbortController | null = null;
/** 文件内容版本号：下载/删除成功后递增，配合 stat 指纹让包缓存失效 */
let contentVersion = 0;
let packCache: { sig: string; pack: LocalOcrPack } | null = null;

let umiCached = false;
let umiCachedPath = '';
let umiJob: LocalOcrJob = { phase: 'idle', percent: 0, message: '' };
let umiAbort: AbortController | null = null;

export function localOcrCached(): LocalOcrStatus | null {
  if (cached && cached.dir !== localOcrDir()) return null;
  return cached;
}

/** 同步问「现在能不能用」：设置页判定、识别前门禁用 */
export function localOcrReady(): boolean {
  return localOcrCached()?.installed === true;
}

export function localOcrJobState(): LocalOcrJob {
  return job;
}

export function umiOcrCached(): boolean {
  return umiCached && umiCachedPath === umiOcrPath();
}

export function umiOcrJobState(): LocalOcrJob {
  return umiJob;
}

/** 只给测试用：重置模块级缓存，避免用例之间互相污染 */
export function resetLocalOcrCacheForTest(): void {
  cached = null;
  refreshing = null;
  job = { phase: 'idle', percent: 0, message: '' };
  abort = null;
  contentVersion = 0;
  packCache = null;
  umiCached = false;
  umiCachedPath = '';
  umiJob = { phase: 'idle', percent: 0, message: '' };
  umiAbort = null;
}

export function setLocalOcrCacheForTest(status: LocalOcrStatus | null): void {
  cached = status;
}

/** 现查目录。只看文件在不在、字节数对不对（够快，手机大文件也不读内容） */
export async function localOcrStatus(app: App | null | undefined): Promise<LocalOcrStatus> {
  const dir = localOcrDir();
  const adapter = app?.vault?.adapter;
  const missing: string[] = [];
  let bytes = 0;
  for (const file of LOCAL_OCR_FILES) {
    const path = `${dir}/${file.name}`;
    let ok = false;
    if (adapter) {
      try {
        if (await adapter.exists(path)) {
          const stat = await adapter.stat(path);
          const rawSize = (stat as { size?: unknown } | null)?.size;
          const known = rawSize !== undefined && rawSize !== null && Number.isFinite(Number(rawSize));
          const size = known ? Number(rawSize) : 0;
          /* 明确的 0 字节是空文件，不能算就绪；只有适配器确实不报 size 时才放行 */
          if (!known || size === file.bytes) {
            ok = true;
            bytes += known ? size : file.bytes;
          }
        }
      } catch {
        ok = false;
      }
    }
    if (!ok) missing.push(file.name);
  }
  return { installed: missing.length === 0, missing, dir, bytes, checkedAt: Date.now() };
}

/** 刷新缓存；返回值表示「和缓存相比有没有变化」（调用方据此决定要不要重绘） */
export async function refreshLocalOcrStatus(app: App | null | undefined): Promise<boolean> {
  if (job.phase === 'downloading') return false;
  if (refreshing) return refreshing;
  const before = localOcrCached();
  refreshing = localOcrStatus(app)
    .then((next) => {
      const changed =
        !before ||
        before.installed !== next.installed ||
        before.dir !== next.dir ||
        before.missing.join(',') !== next.missing.join(',');
      cached = next;
      return changed;
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

/** 刷新 Umi-OCR 是否已下载（按文件是否存在 + 大小判断） */
export async function refreshUmiOcrStatus(app: App | null | undefined): Promise<boolean> {
  const path = umiOcrPath();
  let ok = false;
  try {
    const adapter = app?.vault?.adapter;
    if (adapter && (await adapter.exists(path))) {
      const stat = await adapter.stat(path);
      const rawSize = (stat as { size?: unknown } | null)?.size;
      const known = rawSize !== undefined && rawSize !== null && Number.isFinite(Number(rawSize));
      ok = !known || Number(rawSize) >= UMI_OCR_BYTES * 0.99;
    }
  } catch {
    ok = false;
  }
  const changed = umiCached !== ok || umiCachedPath !== path;
  umiCached = ok;
  umiCachedPath = path;
  return changed;
}

/* ─────────── 下载与校验 ─────────── */

/** 取消进行中的内置引擎下载（设置页「取消」用；换目录/卸载时也可调） */
export function cancelLocalOcrDownload(): void {
  abort?.abort();
}

/** 取消进行中的 Umi-OCR 下载 */
export function cancelUmiOcrDownload(): void {
  umiAbort?.abort();
}

function abortError(): Error {
  const err = new Error('aborted');
  err.name = 'AbortError';
  return err;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

/** 拷一份独立的 ArrayBuffer（兼容 SharedArrayBuffer 承载的视图与宿主写盘签名） */
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/** 计算字节的 SHA-256 小写十六进制；环境没有 WebCrypto 时返回空串 */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  try {
    const subtle = window.crypto?.subtle;
    if (!subtle) return '';
    const buf = toArrayBuffer(bytes);
    const digest = await subtle.digest('SHA-256', buf);
    const view = new Uint8Array(digest);
    let out = '';
    for (let i = 0; i < view.length; i += 1) out += view[i].toString(16).padStart(2, '0');
    return out;
  } catch {
    return '';
  }
}

/** requestUrl 没有 signal 参数：用 abort 事件 raced 掉，至少让调用方与界面立刻停下 */
async function requestUrlAbortable(url: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  throwIfAborted(signal);
  const pending = requestUrl({ url, method: 'GET' }).then((res) => res.arrayBuffer);
  if (!signal) return pending;
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const onAbort = (): void => {
      signal.removeEventListener('abort', onAbort);
      reject(abortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    pending.then(
      (buf) => {
        signal.removeEventListener('abort', onAbort);
        if (signal.aborted) reject(abortError());
        else resolve(buf);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

/**
 * 拉一个文件（带进度）；fetch 失败（跨域/网络策略）时退回宿主 requestUrl。
 * 传入 expected 时把「下了一半就断」也算这次源失败，继续换下一个镜像，
 * 而不是把半截字节带回调用方让整次下载卡死在一个坏源上。
 */
async function fetchBytes(
  urls: readonly string[],
  signal: AbortSignal | undefined,
  onLoaded: (loaded: number, total: number) => void,
  expected?: number,
): Promise<Uint8Array> {
  let lastErr: unknown = null;
  const sizeOk = (got: number): boolean => {
    if (!expected || got === expected) return true;
    lastErr = new Error(`size mismatch: ${got} / ${expected}`);
    return false;
  };
  for (const url of urls) {
    throwIfAborted(signal);
    try {
      const res = await window.fetch(url, { signal, credentials: 'omit' });
      if (!res.ok) {
        lastErr = new Error(`HTTP ${res.status}`);
        continue;
      }
      const headerSize = Number(res.headers.get('content-length') || 0);
      if (res.body?.getReader) {
        const reader = res.body.getReader();
        const chunks: Uint8Array[] = [];
        let loaded = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          chunks.push(value);
          loaded += value.byteLength;
          onLoaded(loaded, headerSize || 0);
        }
        if (!sizeOk(loaded)) continue;
        const out = new Uint8Array(loaded);
        let at = 0;
        for (const chunk of chunks) {
          out.set(chunk, at);
          at += chunk.byteLength;
        }
        return out;
      }
      const buf = new Uint8Array(await res.arrayBuffer());
      onLoaded(buf.byteLength, headerSize || buf.byteLength);
      if (!sizeOk(buf.byteLength)) continue;
      return buf;
    } catch (e) {
      if (signal?.aborted) throw abortError();
      lastErr = e;
    }
    /* fetch 被拦时换宿主网络栈再试一次（桌面/手机都可用，自带跨域绕过） */
    try {
      const buf = await requestUrlAbortable(url, signal);
      onLoaded(buf.byteLength, buf.byteLength);
      if (!sizeOk(buf.byteLength)) continue;
      return new Uint8Array(buf);
    } catch (e) {
      if (signal?.aborted) throw abortError();
      lastErr = e;
    }
  }
  const err = lastErr instanceof Error ? lastErr : new Error('download failed');
  throw err;
}

async function writeBinaryAtomic(app: App, path: string, bytes: Uint8Array): Promise<void> {
  const adapter = app.vault.adapter;
  const dir = path.slice(0, path.lastIndexOf('/'));
  const tmp = `${path}.tmp`;
  const buf = toArrayBuffer(bytes);
  if (dir && !(await adapter.exists(dir))) await adapter.mkdir(dir);
  await adapter.writeBinary(tmp, buf);
  try {
    await adapter.rename(tmp, path);
  } catch {
    await adapter.writeBinary(path, buf);
    await adapter.remove(tmp).catch(() => undefined);
  }
}

/** 解 gzip（运行环境没有 DecompressionStream 时抛错，由调用方退回单文件下载） */
export async function gunzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  const DS = (window as unknown as { DecompressionStream?: new (format: 'gzip') => DecompressionStream })
    .DecompressionStream;
  if (typeof DS !== 'function') throw new Error('DecompressionStream unavailable');
  const stream = new Blob([toArrayBuffer(bytes)]).stream().pipeThrough(new DS('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** 解析 ustar（npm tgz 解压后的 tar）：返回「完整路径 → 文件字节」；只收普通文件 */
export function tarEntries(tar: Uint8Array): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  const dec = new TextDecoder('utf-8');
  const field = (start: number, len: number): string =>
    dec.decode(tar.subarray(start, start + len)).replace(/\0.*$/s, '').trim();
  let offset = 0;
  while (offset + 512 <= tar.byteLength) {
    const size = parseInt(field(offset + 124, 12), 8) || 0;
    const type = tar[offset + 156];
    if (!field(offset, 100)) break;
    const prefix = field(offset + 345, 155);
    const name = field(offset, 100);
    const full = prefix ? `${prefix}/${name}` : name;
    const dataStart = offset + 512;
    /* '0' 或 '\0' 才是普通文件；目录（5）、pax 头（x/g）等跳过 */
    if (type === 0 || type === 48) out.set(full, tar.subarray(dataStart, dataStart + size));
    offset = dataStart + Math.ceil(size / 512) * 512;
  }
  return out;
}

/**
 * 下载内置 OCR 引擎到数据目录。
 *
 * 整包优先：三个模型文件来自同一个 npm 包，国内直链慢且 scoped 包在 npmmirror
 * 不开放单文件，先整包下一个 14 MB 的 tgz（约 6 秒）解出三个文件；整包失败
 * 或运行环境不支持解压时退回逐文件多镜像下载。每个文件仍校验字节数 + SHA-256
 * 后原子写入；已有且大小正确的文件跳过，断在网络中途再点一次只补缺的那几个。
 * 取消时删掉半截的 .tmp。
 */
export async function downloadLocalOcr(
  app: App,
  opts: LocalOcrDownloadOptions = {},
): Promise<LocalOcrStatus> {
  if (job.phase === 'downloading' || job.phase === 'verifying') {
    throw new Error('download in progress');
  }
  const ctrl = new AbortController();
  abort = ctrl;
  const signal = ctrl.signal;
  const forwardAbort = (): void => ctrl.abort();
  if (opts.signal) {
    if (opts.signal.aborted) ctrl.abort();
    else opts.signal.addEventListener('abort', forwardAbort, { once: true });
  }
  packCache = null;
  job = { phase: 'downloading', percent: 0, message: '' };
  const dir = localOcrDir();
  const adapter = app.vault.adapter;
  try {
    const todo: LocalOcrFile[] = [];
    for (const file of LOCAL_OCR_FILES) {
      const path = `${dir}/${file.name}`;
      let skip = false;
      try {
        if (await adapter.exists(path)) {
          const stat = await adapter.stat(path);
          const rawSize = (stat as { size?: unknown } | null)?.size;
          if (rawSize !== undefined && rawSize !== null && Number(rawSize) === file.bytes) skip = true;
        }
      } catch {
        skip = false;
      }
      if (!skip) todo.push(file);
    }
    const totalBytes = todo.reduce((sum, f) => sum + f.bytes, 0) || 1;
    let doneBytes = 0;
    /* 进度只增不减：整包下完解出后几个文件时，单个文件的字节数小于整包，
       没有水位线的话百分比会先闪回再跳上去 */
    let lastPercent = 0;
    const total = todo.length;
    /* 整包只下一次：解出来的模型文件留在内存里，后面几轮直接取 */
    let archive: Map<string, Uint8Array> | null = null;
    let archiveTried = false;
    const archiveSupported =
      typeof (window as unknown as { DecompressionStream?: unknown }).DecompressionStream === 'function';
    for (let i = 0; i < todo.length; i += 1) {
      throwIfAborted(signal);
      const file = todo[i];
      const path = `${dir}/${file.name}`;
      const startPercent = Math.max(lastPercent, Math.min(98, Math.round((doneBytes / totalBytes) * 100)));
      lastPercent = startPercent;
      job = { phase: 'downloading', percent: startPercent, message: file.name };
      const report = (loaded: number, declared: number, fallback = file.bytes): void => {
        const fileTotal = declared > 0 ? declared : fallback;
        const percent = Math.max(lastPercent, Math.min(98, Math.round(((doneBytes + Math.min(loaded, fileTotal)) / totalBytes) * 100)));
        lastPercent = percent;
        const info: LocalOcrProgress = {
          phase: 'downloading',
          file: file.name,
          index: i,
          total,
          loaded,
          bytes: fileTotal,
          percent,
        };
        job = { phase: 'downloading', percent, message: file.name };
        opts.onProgress?.(info);
      };
      let bytes: Uint8Array | null = null;
      let archiveErr: unknown = null;
      if (file.archivePath && archiveSupported && (archive || !archiveTried)) {
        try {
          if (!archive) {
            archiveTried = true;
            const tgz = await fetchBytes(
              [OCR_MODELS_TGZ_URL],
              signal,
              (loaded, declared) => report(loaded, declared || OCR_MODELS_TGZ_BYTES, OCR_MODELS_TGZ_BYTES),
              OCR_MODELS_TGZ_BYTES,
            );
            throwIfAborted(signal);
            if (tgz.byteLength !== OCR_MODELS_TGZ_BYTES) {
              throw new Error(`archive size mismatch: ${tgz.byteLength} / ${OCR_MODELS_TGZ_BYTES}`);
            }
            const tgzHex = await sha256Hex(tgz);
            if (tgzHex && tgzHex !== OCR_MODELS_TGZ_SHA256) throw new Error('archive checksum mismatch');
            archive = tarEntries(await gunzipBytes(tgz));
          }
          const entry = archive.get(file.archivePath);
          if (!entry) throw new Error(`archive missing ${file.archivePath}`);
          bytes = entry.slice();
          report(bytes.byteLength, file.bytes);
        } catch (e) {
          if ((e as Error)?.name === 'AbortError' || signal.aborted) throw e;
          /* 整包失败（被拦 / 解压不可用）不中断：当前和后面几个文件退回单文件镜像 */
          archiveErr = e;
          archive = null;
        }
      }
      if (!bytes) {
        try {
          bytes = await fetchBytes(file.urls, signal, report, file.bytes);
        } catch (e) {
          if ((e as Error)?.name === 'AbortError' || signal.aborted) throw e;
          const err = archiveErr ?? e;
          const why = err instanceof Error ? err.message : 'unknown error';
          throw new Error(`download ${file.name} failed: ${why}`);
        }
      }
      throwIfAborted(signal);
      if (bytes.byteLength !== file.bytes) {
        throw new Error(`${file.name} size mismatch: ${bytes.byteLength} / ${file.bytes}`);
      }
      const verifyPercent = Math.max(lastPercent, Math.min(99, Math.round(((doneBytes + file.bytes) / totalBytes) * 100)));
      lastPercent = verifyPercent;
      job = { phase: 'verifying', percent: verifyPercent, message: file.name };
      opts.onProgress?.({
        phase: 'verifying',
        file: file.name,
        index: i,
        total,
        loaded: bytes.byteLength,
        bytes: file.bytes,
        percent: verifyPercent,
      });
      const hex = await sha256Hex(bytes);
      if (hex && hex !== file.sha256) throw new Error(`${file.name} checksum mismatch`);
      throwIfAborted(signal);
      await writeBinaryAtomic(app, path, bytes);
      throwIfAborted(signal);
      doneBytes += file.bytes;
    }
    contentVersion += 1;
    const next = await localOcrStatus(app);
    if (!next.installed) throw new Error('files incomplete after write');
    cached = { ...next, dir };
    job = { phase: 'done', percent: 100, message: '' };
    opts.onProgress?.({
      phase: 'done',
      file: '',
      index: total,
      total,
      loaded: next.bytes,
      bytes: next.bytes,
      percent: 100,
    });
    return next;
  } catch (e) {
    if ((e as Error)?.name === 'AbortError' || signal.aborted) {
      job = { phase: 'cancelled', percent: 0, message: '' };
    } else {
      job = { phase: 'error', percent: 0, message: (e as Error)?.message || String(e) };
    }
    throw e;
  } finally {
    if (opts.signal) opts.signal.removeEventListener('abort', forwardAbort);
    if (abort === ctrl) abort = null;
  }
}

/** 删除已下载的内置引擎文件（设置页「删除」；下次识别前提示重新下载） */
export async function deleteLocalOcr(app: App | null | undefined): Promise<void> {
  const adapter = app?.vault?.adapter;
  if (!adapter) return;
  const dir = localOcrDir();
  for (const file of LOCAL_OCR_FILES) {
    const path = `${dir}/${file.name}`;
    try {
      if (await adapter.exists(path)) await adapter.remove(path);
      if (await adapter.exists(`${path}.tmp`)) await adapter.remove(`${path}.tmp`);
    } catch {
      /* 单个删不掉继续删别的 */
    }
  }
  cached = { installed: false, missing: LOCAL_OCR_FILES.map((f) => f.name), dir, bytes: 0, checkedAt: Date.now() };
  contentVersion += 1;
  packCache = null;
  if (job.phase !== 'downloading' && job.phase !== 'verifying') {
    job = { phase: 'idle', percent: 0, message: '' };
  }
}

/**
 * 下载 Umi-OCR Rapid 自解压包（Windows 桌面）。
 *
 * 只负责落到 `ocr-engine/umi-ocr/` 并返回路径；解压与启动仍由用户双击完成
 * （插件运行在 Obsidian 渲染进程里，没有稳定的子进程执行环境）。
 */
export async function downloadUmiOcr(
  app: App,
  opts: LocalOcrDownloadOptions = {},
): Promise<string> {
  if (umiJob.phase === 'downloading') throw new Error('download in progress');
  const ctrl = new AbortController();
  umiAbort = ctrl;
  const signal = ctrl.signal;
  const forwardAbort = (): void => ctrl.abort();
  if (opts.signal) {
    if (opts.signal.aborted) ctrl.abort();
    else opts.signal.addEventListener('abort', forwardAbort, { once: true });
  }
  umiJob = { phase: 'downloading', percent: 0, message: UMI_OCR_EXE };
  const path = umiOcrPath();
  try {
    const bytes = await fetchBytes([UMI_OCR_URL], signal, (loaded, total) => {
      const pct = Math.min(98, Math.round((loaded / (total || UMI_OCR_BYTES)) * 100));
      umiJob = { phase: 'downloading', percent: pct, message: UMI_OCR_EXE };
      opts.onProgress?.({
        phase: 'downloading',
        file: UMI_OCR_EXE,
        index: 0,
        total: 1,
        loaded,
        bytes: total || UMI_OCR_BYTES,
        percent: pct,
      });
    });
    throwIfAborted(signal);
    if (bytes.byteLength < UMI_OCR_BYTES * 0.9) throw new Error('downloaded file is incomplete');
    await writeBinaryAtomic(app, path, bytes);
    throwIfAborted(signal);
    umiCached = true;
    umiCachedPath = path;
    umiJob = { phase: 'done', percent: 100, message: '' };
    opts.onProgress?.({ phase: 'done', file: UMI_OCR_EXE, index: 1, total: 1, loaded: bytes.byteLength, bytes: bytes.byteLength, percent: 100 });
    return path;
  } catch (e) {
    if ((e as Error)?.name === 'AbortError' || signal.aborted) {
      umiJob = { phase: 'cancelled', percent: 0, message: '' };
    } else {
      umiJob = { phase: 'error', percent: 0, message: (e as Error)?.message || String(e) };
    }
    throw e;
  } finally {
    if (opts.signal) opts.signal.removeEventListener('abort', forwardAbort);
    if (umiAbort === ctrl) umiAbort = null;
  }
}

/** 读盘：四个文件齐了才返回；缺一个返回 null（调用方给「请先下载」） */
export async function readLocalOcrPack(app: App | null | undefined): Promise<LocalOcrPack | null> {
  const adapter = app?.vault?.adapter;
  if (!adapter) return null;
  const dir = localOcrDir();
  try {
    /* 每页都读 26 MB 再重建 ONNX 会话太贵：用目录 + 文件 stat + 内容版本号
       做指纹，文件没变就复用同一份 pack 对象，让引擎层按引用命中会话缓存。 */
    let sig = `${dir}|${contentVersion}`;
    for (const file of LOCAL_OCR_FILES) {
      const path = `${dir}/${file.name}`;
      if (!(await adapter.exists(path))) {
        packCache = null;
        return null;
      }
      let size = '';
      let mtime = '';
      try {
        const st = await adapter.stat(path);
        if (st) {
          if (Number.isFinite(st.size)) size = String(st.size);
          if (Number.isFinite(st.mtime)) mtime = String(st.mtime);
        }
      } catch {
        /* stat 失败不影响后续读取，按未知指纹处理 */
      }
      sig += `|${file.name}:${size}:${mtime}`;
    }
    if (packCache && packCache.sig === sig) return packCache.pack;
    const read = async (name: string): Promise<ArrayBuffer> => {
      const path = `${dir}/${name}`;
      if (!(await adapter.exists(path))) throw new Error(`missing ${name}`);
      return adapter.readBinary(path);
    };
    const [wasm, det, rec, keysBuf] = await Promise.all([
      read('ort-wasm-simd.wasm'),
      read('ch_PP-OCRv4_det_infer.onnx'),
      read('ch_PP-OCRv4_rec_infer.onnx'),
      read('ppocr_keys_v1.txt'),
    ]);
    const keys = new TextDecoder('utf-8').decode(new Uint8Array(keysBuf));
    const pack: LocalOcrPack = {
      wasm: new Uint8Array(wasm),
      det: new Uint8Array(det),
      rec: new Uint8Array(rec),
      keys,
    };
    cached = {
      installed: true,
      missing: [],
      dir,
      bytes: wasm.byteLength + det.byteLength + rec.byteLength + keysBuf.byteLength,
      checkedAt: Date.now(),
    };
    packCache = { sig, pack };
    return pack;
  } catch {
    packCache = null;
    return null;
  }
}

/** 测试辅助：给设置页渲染提供一个「已就绪」的假缓存 */
export function markLocalOcrReadyForTest(dir = localOcrDir()): void {
  cached = { installed: true, missing: [], dir, bytes: 26_500_000, checkedAt: Date.now() };
}

