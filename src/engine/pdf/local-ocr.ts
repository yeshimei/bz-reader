/* ============================================================
 * bz-reader · 内置本地 OCR（engine/pdf/local-ocr.ts）
 *
 * 不联网、不依赖 Python/Umi-OCR：在 Obsidian 渲染进程里跑 ONNX Runtime
 * （WebAssembly 单线程）+ PaddleOCR v4 中文检测/识别模型。
 *
 * 为什么不用 Web Worker / 多线程：
 *   Obsidian 移动端 CSP 不认 blob:/data: 脚本，Worker 建不起来，SharedArrayBuffer
 *   也不保证可用。这里固定 numThreads=1，直接吃本地读出来的 wasm 字节；
 *   重活（检测 / 逐行识别）之间 `await 0` 让出主线程，界面不卡死。
 *
 * 预处理 / 后处理按 PaddleOCR 官方口径实现（DB 概率图 → 连通域 → 合并行 →
 * unclip 扩框 → 逐行识别 → CTC 贪心解码）。纯函数单独导出，方便单测。
 * ============================================================ */

import { t } from '../../i18n';
import { orderOcrLines, type OcrLine, type ParsedOcr } from './ocr';

export interface LocalOcrAssets {
  wasm: Uint8Array;
  det: Uint8Array;
  rec: Uint8Array;
  /** ppocr_keys_v1.txt 原文 */
  keys: string;
}

export interface RgbaImage {
  width: number;
  height: number;
  /** RGBA，长度 = width * height * 4 */
  data: Uint8ClampedArray | Uint8Array;
}

export interface PixelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LocalOcrProgress {
  stage: 'det' | 'rec';
  done: number;
  total: number;
}

export interface LocalOcrOptions {
  signal?: AbortSignal;
  onProgress?: (info: LocalOcrProgress) => void;
}

/** 检测输入长边上限；宽高各自向上取 32 的倍数（PaddleOCR 的卷积下采样要求） */
export const LOCAL_OCR_DET_MAX_SIDE = 960;
/** 检测概率阈值 */
export const LOCAL_OCR_DET_THRESHOLD = 0.3;
/** DB 框外扩系数（PaddleOCR unclip ratio） */
export const LOCAL_OCR_UNCLIP_RATIO = 1.5;
/** 识别输入高度 */
export const LOCAL_OCR_REC_HEIGHT = 48;
/** 识别置信度低于这个值的行丢掉，避免噪声变成「字」 */
export const LOCAL_OCR_MIN_CONFIDENCE = 0.45;

export function parseDictionary(text: string): string[] {
  const rows = String(text ?? '').replace(/\r/g, '').split('\n');
  /* 文件末尾的换行不算字符；PaddleOCR 的字典末尾还要补一个空格字符 */
  if (rows.length && rows[rows.length - 1] === '') rows.pop();
  return [...rows, ' '];
}

export function detInputSize(width: number, height: number, maxSide = LOCAL_OCR_DET_MAX_SIDE): { w: number; h: number } {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  const scale = Math.min(1, maxSide / Math.max(safeW, safeH));
  const w = Math.max(32, Math.ceil((safeW * scale) / 32) * 32);
  const h = Math.max(32, Math.ceil((safeH * scale) / 32) * 32);
  return { w, h };
}

/** 双线性采样（只处理 RGBA，四个通道都插值；图像边缘夹紧） */
function sampleRgba(
  src: Uint8ClampedArray | Uint8Array,
  sw: number,
  sh: number,
  sx: number,
  sy: number,
  out: Uint8ClampedArray | number[],
): void {
  const cx = Math.min(sw - 1, Math.max(0, sx));
  const cy = Math.min(sh - 1, Math.max(0, sy));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(sw - 1, x0 + 1);
  const y1 = Math.min(sh - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;
  const i00 = (y0 * sw + x0) * 4;
  const i10 = (y0 * sw + x1) * 4;
  const i01 = (y1 * sw + x0) * 4;
  const i11 = (y1 * sw + x1) * 4;
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;
  for (let c = 0; c < 3; c += 1) {
    out[c] = src[i00 + c] * w00 + src[i10 + c] * w10 + src[i01 + c] * w01 + src[i11 + c] * w11;
  }
  out[3] =
    src[i00 + 3] * w00 + src[i10 + 3] * w10 + src[i01 + 3] * w01 + src[i11 + 3] * w11;
}

/** 缩放到 dw×dh，返回 RGBA 数组（检测与识别共用同一套双线性） */
export function resizeRgba(
  image: RgbaImage,
  dw: number,
  dh: number,
  crop?: { x: number; y: number; w: number; h: number },
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(dw * dh * 4);
  const src = image.data;
  const sw = image.width;
  const sh = image.height;
  const x0 = crop ? crop.x : 0;
  const y0 = crop ? crop.y : 0;
  const cw = crop ? crop.w : sw;
  const ch = crop ? crop.h : sh;
  const tmp = [0, 0, 0, 255];
  let oi = 0;
  for (let y = 0; y < dh; y += 1) {
    const sy = y0 + ((y + 0.5) * ch) / dh - 0.5;
    for (let x = 0; x < dw; x += 1) {
      const sx = x0 + ((x + 0.5) * cw) / dw - 0.5;
      sampleRgba(src, sw, sh, sx, sy, tmp);
      out[oi] = Math.round(tmp[0]);
      out[oi + 1] = Math.round(tmp[1]);
      out[oi + 2] = Math.round(tmp[2]);
      out[oi + 3] = 255;
      oi += 4;
    }
  }
  return out;
}

const DET_MEAN = [0.485, 0.456, 0.406] as const;
const DET_STD = [0.229, 0.224, 0.225] as const;

/** 检测输入：CHW、BGR、ImageNet 归一化 */
export function buildDetInput(rgba: Uint8ClampedArray, w: number, h: number): Float32Array {
  const plane = w * h;
  const out = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i += 1) {
    const r = rgba[i * 4] / 255;
    const g = rgba[i * 4 + 1] / 255;
    const b = rgba[i * 4 + 2] / 255;
    out[i] = (b - DET_MEAN[0]) / DET_STD[0];
    out[plane + i] = (g - DET_MEAN[1]) / DET_STD[1];
    out[2 * plane + i] = (r - DET_MEAN[2]) / DET_STD[2];
  }
  return out;
}

/** 识别输入：CHW、BGR、归一化到 [-1, 1] */
export function buildRecInput(rgba: Uint8ClampedArray, w: number, h: number): Float32Array {
  const plane = w * h;
  const out = new Float32Array(3 * plane);
  for (let i = 0; i < plane; i += 1) {
    const r = rgba[i * 4] / 127.5 - 1;
    const g = rgba[i * 4 + 1] / 127.5 - 1;
    const b = rgba[i * 4 + 2] / 127.5 - 1;
    out[i] = b;
    out[plane + i] = g;
    out[2 * plane + i] = r;
  }
  return out;
}

/** 8 邻域连通域（检测概率图 > threshold） */
export function connectedBoxes(
  prob: Float32Array | number[],
  w: number,
  h: number,
  threshold = LOCAL_OCR_DET_THRESHOLD,
): Array<PixelBox & { count: number }> {
  const seen = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  const out: Array<PixelBox & { count: number }> = [];
  for (let i = 0; i < w * h; i += 1) {
    if (seen[i] || prob[i] <= threshold) continue;
    let sp = 0;
    stack[sp++] = i;
    seen[i] = 1;
    let minX = w;
    let minY = h;
    let maxX = 0;
    let maxY = 0;
    let count = 0;
    while (sp > 0) {
      const p = stack[--sp];
      const x = p % w;
      const y = (p / w) | 0;
      count += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= h) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx < 0 || nx >= w) continue;
          const q = ny * w + nx;
          if (!seen[q] && prob[q] > threshold) {
            seen[q] = 1;
            stack[sp++] = q;
          }
        }
      }
    }
    out.push({ x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1, count });
  }
  return out;
}

/** 过滤碎点：至少 4 个像素、宽高都不小于 2 */
export function cleanDetBoxes(boxes: ReadonlyArray<PixelBox & { count: number }>): PixelBox[] {
  return boxes
    .filter((b) => b.count >= 4 && b.w >= 2 && b.h >= 2)
    .map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h }));
}

/**
 * 把同一行的检测碎片合并成整行。
 *
 * DB 模型通常一行本身就连成一片；遇到字距大、分栏或低对比时可能断成几块。
 * 只有纵向重叠 >= 较矮块的一半、且横向间距 <= 较高块的 1.6 倍才合并。
 */
export function mergeLineBoxes(boxes: ReadonlyArray<PixelBox>): PixelBox[] {
  const list = boxes.map((b) => ({ ...b }));
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < list.length && !changed; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const a = list[i];
        const b = list[j];
        const overlap = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        const minH = Math.min(a.h, b.h);
        if (overlap < minH * 0.5) continue;
        const gap = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w));
        if (gap > Math.max(a.h, b.h) * 1.6) continue;
        const x2 = Math.max(a.x + a.w, b.x + b.w);
        const y2 = Math.max(a.y + a.h, b.y + b.h);
        a.x = Math.min(a.x, b.x);
        a.y = Math.min(a.y, b.y);
        a.w = x2 - a.x;
        a.h = y2 - a.y;
        list.splice(j, 1);
        changed = true;
        break;
      }
    }
  }
  return list;
}

/** 按 DB 口径把文字核外扩到完整字框，并夹在页面内 */
export function unclipBox(box: PixelBox, pageW: number, pageH: number, ratio = LOCAL_OCR_UNCLIP_RATIO): PixelBox {
  const w = Math.max(1, box.w);
  const h = Math.max(1, box.h);
  const distance = (w * h * ratio) / (2 * (w + h));
  const x0 = Math.max(0, Math.floor(box.x - distance));
  const y0 = Math.max(0, Math.floor(box.y - distance));
  const x1 = Math.min(pageW, Math.ceil(box.x + box.w + distance));
  const y1 = Math.min(pageH, Math.ceil(box.y + box.h + distance));
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

/** CTC 贪心解码：blank=0，跳过重复，字典下标 = bi - 1 */
export function decodeCtc(
  data: Float32Array | number[],
  dims: readonly number[],
  dict: readonly string[],
): { text: string; confidence: number } {
  const T = Math.max(0, Math.floor(dims[1] ?? 0));
  const C = Math.max(0, Math.floor(dims[2] ?? 0));
  if (!T || !C) return { text: '', confidence: 0 };
  let out = '';
  let sum = 0;
  let n = 0;
  let prev = 0;
  for (let ti = 0; ti < T; ti += 1) {
    let best = 0;
    let bestIdx = 0;
    const off = ti * C;
    for (let c = 0; c < C; c += 1) {
      const v = data[off + c];
      if (v > best) {
        best = v;
        bestIdx = c;
      }
    }
    if (bestIdx !== 0 && bestIdx !== prev) {
      const ch = dict[bestIdx - 1];
      if (ch !== undefined) {
        out += ch;
        sum += best;
        n += 1;
      }
    }
    prev = bestIdx;
  }
  return { text: out, confidence: n ? sum / n : 0 };
}

/* ─────────── ORT 会话缓存 ─────────── */

interface OrtSessionLike {
  inputNames: readonly string[];
  outputNames: readonly string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: Float32Array; dims: readonly number[] }>>;
}

interface OrtModuleLike {
  env: { wasm: { wasmBinary?: Uint8Array | ArrayBuffer; numThreads?: number; simd?: boolean; proxy?: boolean } };
  Tensor: new (type: 'float32', data: Float32Array, dims: readonly number[]) => unknown;
  InferenceSession: { create(bytes: Uint8Array, opts?: Record<string, unknown>): Promise<OrtSessionLike> };
}

let ortPromise: Promise<OrtModuleLike> | null = null;
let sessionAssets: LocalOcrAssets | null = null;
let sessionPromise: Promise<{ ort: OrtModuleLike; det: OrtSessionLike; rec: OrtSessionLike }> | null = null;

async function loadOrt(): Promise<OrtModuleLike> {
  if (!ortPromise) {
    ortPromise = import('../../vendor/ort-wasm.cjs').then((mod) => {
      const m = mod as unknown as { default?: OrtModuleLike } & OrtModuleLike;
      return m.default ?? m;
    });
  }
  return ortPromise;
}

async function ensureSessions(assets: LocalOcrAssets): Promise<{ ort: OrtModuleLike; det: OrtSessionLike; rec: OrtSessionLike }> {
  if (sessionPromise && sessionAssets === assets) return sessionPromise;
  sessionAssets = assets;
  sessionPromise = (async () => {
    const ort = await loadOrt();
    ort.env.wasm.proxy = false;
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.simd = true;
    ort.env.wasm.wasmBinary = assets.wasm;
    const det = await ort.InferenceSession.create(assets.det, { executionProviders: ['wasm'] });
    const rec = await ort.InferenceSession.create(assets.rec, { executionProviders: ['wasm'] });
    return { ort, det, rec };
  })();
  try {
    return await sessionPromise;
  } catch (e) {
    sessionPromise = null;
    sessionAssets = null;
    throw e;
  }
}

/** 删除/重下模型后清掉会话缓存，确保下次重新读盘 */
export function resetLocalOcrEngine(): void {
  sessionPromise = null;
  sessionAssets = null;
}

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const err = new Error(t('notice.pdf.ocrCanceled'));
    err.name = 'AbortError';
    throw err;
  }
}

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 0));
}

/**
 * 整页识别入口。
 *
 * 输入原始页面位图（不做旋转；旋转由壳层在识别前后统一处理），输出与
 * 云端服务同口径的 ParsedOcr：每行带归一化矩形（相对输入图宽高）。
 */
export async function runLocalOcr(
  image: RgbaImage,
  assets: LocalOcrAssets,
  opts: LocalOcrOptions = {},
): Promise<ParsedOcr> {
  if (!image || image.width <= 0 || image.height <= 0 || !image.data) {
    return { lines: [], layout: false, text: '' };
  }
  checkAbort(opts.signal);
  const { ort, det, rec } = await ensureSessions(assets);
  checkAbort(opts.signal);
  await yieldToMain();
  checkAbort(opts.signal);

  const W = image.width;
  const H = image.height;
  const detSize = detInputSize(W, H);
  const small = resizeRgba(image, detSize.w, detSize.h);
  const detData = buildDetInput(small, detSize.w, detSize.h);
  const detTensor = new ort.Tensor('float32', detData, [1, 3, detSize.h, detSize.w]);
  opts.onProgress?.({ stage: 'det', done: 0, total: 1 });
  const detOut = await det.run({ [det.inputNames[0]]: detTensor });
  checkAbort(opts.signal);
  const detTensorOut = detOut[det.outputNames[0]];
  const prob = detTensorOut?.data;
  if (!prob) return { lines: [], layout: false, text: '' };

  const rawBoxes = cleanDetBoxes(connectedBoxes(prob, detSize.w, detSize.h));
  const rx = W / detSize.w;
  const ry = H / detSize.h;
  const scaled = rawBoxes.map((b) => ({
    x: b.x * rx,
    y: b.y * ry,
    w: b.w * rx,
    h: b.h * ry,
  }));
  const merged = mergeLineBoxes(scaled).map((b) => unclipBox(b, W, H));
  /* 先按行排序（阅读顺序），再逐行识别，方便进度提示 */
  merged.sort((a, b) => a.y - b.y || a.x - b.x);
  await yieldToMain();

  const dict = parseDictionary(assets.keys);
  const lines: OcrLine[] = [];
  const total = merged.length;
  for (let i = 0; i < total; i += 1) {
    checkAbort(opts.signal);
    const box = merged[i];
    const cropW = Math.max(1, Math.round(box.w));
    const cropH = Math.max(1, Math.round(box.h));
    const recW = Math.min(1920, Math.max(8, Math.round((cropW * LOCAL_OCR_REC_HEIGHT) / cropH)));
    const recRgba = resizeRgba(image, recW, LOCAL_OCR_REC_HEIGHT, { x: box.x, y: box.y, w: cropW, h: cropH });
    const recData = buildRecInput(recRgba, recW, LOCAL_OCR_REC_HEIGHT);
    const recTensor = new ort.Tensor('float32', recData, [1, 3, LOCAL_OCR_REC_HEIGHT, recW]);
    const recOut = await rec.run({ [rec.inputNames[0]]: recTensor });
    checkAbort(opts.signal);
    const outTensor = recOut[rec.outputNames[0]];
    if (outTensor) {
      const decoded = decodeCtc(outTensor.data, outTensor.dims, dict);
      const text = decoded.text.trim();
      if (text && decoded.confidence >= LOCAL_OCR_MIN_CONFIDENCE) {
        lines.push({
          text,
          confidence: Math.round(decoded.confidence * 1000) / 1000,
          rect: {
            left: box.x / W,
            top: box.y / H,
            width: box.w / W,
            height: box.h / H,
          },
        });
      }
    }
    opts.onProgress?.({ stage: 'rec', done: i + 1, total });
    if (i % 2 === 1) await yieldToMain();
  }

  const ordered = orderOcrLines(lines);
  if (!ordered.length) return { lines: [], layout: false, text: '' };
  return { lines: ordered, layout: true, text: '' };
}