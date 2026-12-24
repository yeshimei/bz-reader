/* ============================================================
 * bz-reader · 内置 OCR 的浏览器侧入口（shell/local-ocr.ts）
 *
 * 负责两件纯浏览器的事：把 Blob / base64 图解码成 RGBA 像素，
 * 以及按数据目录读出四个引擎文件后交给 engine/pdf/local-ocr。
 * ============================================================ */

import type { App } from 'obsidian';
import { localOcrDir, readLocalOcrPack, type LocalOcrPack } from '../data/local-ocr';
import { resetLocalOcrEngine, runLocalOcr, type RgbaImage } from '../engine/pdf/local-ocr';
import type { ParsedOcr } from '../engine/pdf/ocr';
import { t } from '../i18n';

/** 上次交给引擎的包：文件变化后拿到的是新对象，先清掉旧 ONNX 会话再重建 */
let lastPack: LocalOcrPack | null = null;

/** 把一张位图解码成 RGBA 像素（优先 createImageBitmap；老环境退回 <img>） */
export async function blobToRgba(blob: Blob): Promise<RgbaImage> {
  let source: ImageBitmap | HTMLImageElement;
  let cleanup: () => void = () => undefined;
  if (typeof createImageBitmap === 'function') {
    source = await createImageBitmap(blob);
    cleanup = () => {
      try {
        (source as ImageBitmap).close?.();
      } catch {
        /* ignore */
      }
    };
  } else {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    try {
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('image decode failed'));
        img.src = url;
      });
    } catch (e) {
      URL.revokeObjectURL(url);
      throw e;
    }
    source = img;
    cleanup = () => URL.revokeObjectURL(url);
  }
  try {
    const width = Math.max(1, Math.round((source as ImageBitmap).width || (source as HTMLImageElement).naturalWidth || 1));
    const height = Math.max(1, Math.round((source as ImageBitmap).height || (source as HTMLImageElement).naturalHeight || 1));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('canvas unavailable');
    ctx.drawImage(source, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    return { width, height, data: imageData.data };
  } finally {
    cleanup();
  }
}

/** 不带前缀的 base64（+ mime）→ Blob */
export function base64ToBlob(base64: string, mime = 'image/png'): Blob {
  const clean = String(base64 || '').replace(/^data:[^,]*,/, '');
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime || 'image/png' });
}

export interface LocalRecognizeOptions {
  signal?: AbortSignal;
  onProgress?: (info: { stage: 'det' | 'rec'; done: number; total: number }) => void;
}

/** 用内置引擎识别一张页面位图；引擎文件缺失时抛带目录的提示 */
export async function recognizeLocalBlob(
  app: App | null | undefined,
  blob: Blob,
  opts: LocalRecognizeOptions = {},
): Promise<ParsedOcr> {
  const pack = await readLocalOcrPack(app);
  if (!pack) {
    if (lastPack) {
      resetLocalOcrEngine();
      lastPack = null;
    }
    throw new Error(t('notice.pdf.ocrLocalMissing', { dir: localOcrDir() }));
  }
  if (pack !== lastPack) {
    resetLocalOcrEngine();
    lastPack = pack;
  }
  const image = await blobToRgba(blob);
  return runLocalOcr(image, pack, opts);
}

/** 自检 / 测试用：base64 图直接走内置引擎 */
export async function recognizeLocalBase64(
  app: App | null | undefined,
  base64: string,
  mime = 'image/png',
  opts: LocalRecognizeOptions = {},
): Promise<ParsedOcr> {
  return recognizeLocalBlob(app, base64ToBlob(base64, mime), opts);
}