/* ============================================================
 * bz-reader · OCR 分屏对照的坐标换算（engine/pdf/ocr-split-sync.ts）
 *
 * 左侧是 PDF 页图，右侧是按阅读顺序排的识别文字。两边高度不同，
 * 不能按百分比硬对——要拿「识别行在页面上的视觉位置」当锚点：
 *   · 左滚动 → 右：取左视口顶部落在第几页、页内 top，找右侧该页第一条
 *     底部越过这个位置的行；
 *   · 右滚动 → 左：取右视口顶部第一条可见行，拿它的视觉 top 反算左图位置。
 * 旋转 90/180/270 时行坐标要按 rotateNormRect 转成屏幕方向再比。
 * 这里只有纯函数，方便单测；DOM 控制在 view/ocr-split.ts。
 * ============================================================ */

import { rotateNormRect, type PdfRectArea } from './locator';
import { orderOcrLines, type OcrPage } from './ocr';

export interface SplitLineInfo {
  text: string;
  /** 视觉方向（含旋转）的页内位置 0..1 */
  top: number;
  height: number;
  /** confidence 如果有 */
  confidence?: number;
}

function normDeg(deg: number): number {
  return (((Math.round((Number(deg) || 0) / 90) * 90) % 360) + 360) % 360;
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

/** 识别行在屏幕方向上的页内纵向位置 */
export function visualLineSpan(
  rect: PdfRectArea,
  rotation: number,
): { top: number; height: number; bottom: number } {
  const deg = normDeg(rotation);
  const r = deg ? rotateNormRect(rect, deg) : rect;
  const top = clamp01(r.top);
  const height = Math.max(0, Math.min(1 - top, r.height));
  return { top, height, bottom: top + height };
}

/**
 * 一页的识别结果 → 右侧要画的行（按阅读顺序、带视觉位置）。
 * 没有行坐标（layout=false）时返回空数组，由调用方走整页文字兜底。
 */
export function splitLinesOf(ocr: OcrPage | null, rotation: number): SplitLineInfo[] {
  if (!ocr?.layout || !Array.isArray(ocr.lines) || !ocr.lines.length) return [];
  const out: SplitLineInfo[] = [];
  for (const line of orderOcrLines(ocr.lines)) {
    if (!line.rect) continue;
    const span = visualLineSpan(line.rect, rotation);
    out.push({ text: line.text, top: span.top, height: span.height, confidence: line.confidence });
  }
  return out;
}

/**
 * 左侧页内顶部位置 → 右侧最该对齐的行下标。
 *
 * 取第一条底边越过锚点的行；锚点在最后一行下方就落到最后一行。
 * 空页返回 -1。
 */
export function anchorLineIndex(lines: ReadonlyArray<{ top: number; height: number }>, top: number): number {
  if (!lines.length) return -1;
  const y = clamp01(top);
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].top + lines[i].height > y + 1e-6) return i;
  }
  return lines.length - 1;
}

/** 行下标 → 要传给左图 scrollTo 的页内位置（视觉方向 top） */
export function lineAnchorTop(lines: ReadonlyArray<{ top: number; height: number }>, index: number): number {
  if (!lines.length) return 0;
  const i = Math.min(lines.length - 1, Math.max(0, Math.floor(index)));
  return clamp01(lines[i]?.top ?? 0);
}

/** 无行坐标页按滚动进度折算页内位置 */
export function proportionalAnchorTop(offsetInPage: number, pageHeight: number): number {
  const h = Number(pageHeight);
  if (!Number.isFinite(h) || h <= 0) return 0;
  return clamp01(offsetInPage / h);
}

export interface PageAnchorPosition {
  page: number;
  top: number;
}

/**
 * 连续滚动视口锚点 → 当前页与页内位置。
 *
 * `offsets[i]` 是页元素 offsetTop，`goToPage()` 贴页顶时滚到
 * `offsetTop - gap`，所以二分阈值必须用同一口径；否则页顶正好对齐时
 * 会误判成上一页底部。双页并排同排两页 offsetTop 相同，取左页。
 */
export function visiblePageAnchor(
  offsets: readonly number[],
  heights: readonly number[],
  scrollTop: number,
  gap: number,
  spread = false,
): PageAnchorPosition | null {
  if (!offsets.length) return null;
  const y = Math.max(0, Number(scrollTop) || 0);
  let lo = 0;
  let hi = offsets.length - 1;
  let idx = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (offsets[mid] - gap <= y + 1e-6) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (spread) {
    while (idx > 0 && offsets[idx - 1] === offsets[idx]) idx -= 1;
  }
  const height = Math.max(1, heights[idx] ?? 1);
  const top = clamp01((y - (offsets[idx] - gap)) / height);
  return { page: idx + 1, top };
}

/** 右侧当前顶部行在容器里的滚动偏移：让该行贴着视口上沿（留一点呼吸空间） */
export function scrollTopForLine(
  line: { offsetTop: number; height: number },
  containerTop: number,
  pad = 10,
): number {
  return Math.max(0, Math.round(containerTop + line.offsetTop - pad));
}