/* ============================================================
 * bz-reader · OCR 分屏对照坐标换算（tests/ocr-split-sync.test.ts）
 *
 * 左图与右文高度不同，同步滚动靠「页内视觉位置」对齐：
 *   · 整页斜着/倒着看（旋转 90/180/270）时行矩形要先转成屏幕方向；
 *   · 左图视口顶部落在哪一行，右边就对到那一行；
 *   · 点右边哪一行，左边就跳到那一行。
 * ============================================================ */
import { describe, expect, it } from 'vitest';
import {
  anchorLineIndex,
  lineAnchorTop,
  proportionalAnchorTop,
  scrollTopForLine,
  splitLinesOf,
  visiblePageAnchor,
  visualLineSpan,
} from '../src/engine/pdf/ocr-split-sync';
import type { OcrPage } from '../src/engine/pdf/ocr';

const page = (lines: Array<{ text: string; rect: { left: number; top: number; width: number; height: number } }>): OcrPage => ({
  engine: 'local',
  model: 'ppocr-v4',
  layout: true,
  lines: lines.map((l) => ({ text: l.text, confidence: 0.98, rect: l.rect })),
  text: lines.map((l) => l.text).join('\n'),
  empty: false,
});

describe('visualLineSpan：旋转后的行位置', () => {
  const rect = { left: 0.1, top: 0.2, width: 0.3, height: 0.1 };

  it('0° 原样返回', () => {
    expect(visualLineSpan(rect, 0)).toEqual({ top: 0.2, height: 0.1, bottom: 0.30000000000000004 });
  });

  it('90° 顺时针：行顶来自 left，行高来自 width', () => {
    const span = visualLineSpan(rect, 90);
    expect(span.top).toBeCloseTo(0.1, 6);
    expect(span.height).toBeCloseTo(0.3, 6);
  });

  it('180°：上下翻面', () => {
    const span = visualLineSpan(rect, 180);
    expect(span.top).toBeCloseTo(0.7, 6);
    expect(span.height).toBeCloseTo(0.1, 6);
  });

  it('270°：纵向位置来自右边距', () => {
    const span = visualLineSpan(rect, 270);
    expect(span.top).toBeCloseTo(0.6, 6);
    expect(span.height).toBeCloseTo(0.3, 6);
  });
});

describe('splitLinesOf：按阅读顺序给出带位置的行', () => {
  it('没有 layout 或没有行时返回空数组（调用方走整页文字兜底）', () => {
    expect(splitLinesOf(null, 0)).toEqual([]);
    expect(splitLinesOf({ engine: 'local', layout: false, lines: [], text: 'x' }, 0)).toEqual([]);
  });

  it('两行按 top 排序，并保留置信度', () => {
    const ocr = page([
      { text: '第二行', rect: { left: 0.1, top: 0.5, width: 0.4, height: 0.05 } },
      { text: '第一行', rect: { left: 0.1, top: 0.1, width: 0.4, height: 0.05 } },
    ]);
    const lines = splitLinesOf(ocr, 0);
    expect(lines.map((l) => l.text)).toEqual(['第一行', '第二行']);
    expect(lines[0].top).toBeCloseTo(0.1, 6);
    expect(lines[0].height).toBeCloseTo(0.05, 6);
    expect(lines[0].confidence).toBe(0.98);
  });
});

describe('anchorLineIndex：左图顶部落在哪一行', () => {
  const lines = [
    { top: 0.1, height: 0.05 },
    { top: 0.3, height: 0.05 },
    { top: 0.6, height: 0.05 },
  ];

  it('点在行间空白时取第一条还没结束的行', () => {
    expect(anchorLineIndex(lines, 0.0)).toBe(0);
    expect(anchorLineIndex(lines, 0.12)).toBe(0);
    expect(anchorLineIndex(lines, 0.34)).toBe(1);
    expect(anchorLineIndex(lines, 0.9)).toBe(2);
  });

  it('空页返回 -1', () => {
    expect(anchorLineIndex([], 0.5)).toBe(-1);
  });
});

describe('lineAnchorTop：右侧行 → 左侧页内位置', () => {
  const lines = [
    { top: 0.1, height: 0.05 },
    { top: 0.3, height: 0.05 },
  ];

  it('返回行顶，越界夹紧', () => {
    expect(lineAnchorTop(lines, 0)).toBeCloseTo(0.1, 6);
    expect(lineAnchorTop(lines, 1)).toBeCloseTo(0.3, 6);
    expect(lineAnchorTop(lines, 99)).toBeCloseTo(0.3, 6);
    expect(lineAnchorTop(lines, -3)).toBeCloseTo(0.1, 6);
    expect(lineAnchorTop([], 0)).toBe(0);
  });
});

describe('visiblePageAnchor：视口顶部 → 当前页', () => {
  const offsets = [0, 1020, 2040];
  const heights = [1000, 1000, 1000];
  const gap = 20;

  it('页顶正好贴齐视口顶部时落到这一页，而不是上一页底部', () => {
    expect(visiblePageAnchor(offsets, heights, 1000, gap)).toEqual({ page: 2, top: 0 });
    expect(visiblePageAnchor(offsets, heights, 2020, gap)).toEqual({ page: 3, top: 0 });
  });

  it('页内滚动按 goToPage 的同一口径算 top', () => {
    expect(visiblePageAnchor(offsets, heights, 1500, gap)).toEqual({ page: 2, top: 0.5 });
    expect(visiblePageAnchor(offsets, heights, 999, gap)).toEqual({ page: 1, top: 1 });
  });

  it('双页并排同排两页 offsetTop 相同时取左页', () => {
    expect(visiblePageAnchor([0, 0, 1020, 1020], [1000, 1000, 1000, 1000], 1000, gap, true))
      .toEqual({ page: 3, top: 0 });
  });

  it('空文档返回 null', () => {
    expect(visiblePageAnchor([], [], 0, gap)).toBeNull();
  });
});

describe('整页比例与滚动偏移', () => {
  it('无行坐标页按页内滚动比例折算，夹在 0..1', () => {
    expect(proportionalAnchorTop(300, 600)).toBe(0.5);
    expect(proportionalAnchorTop(-10, 600)).toBe(0);
    expect(proportionalAnchorTop(900, 600)).toBe(1);
    expect(proportionalAnchorTop(10, 0)).toBe(0);
  });

  it('让当前行贴着右侧容器顶部，留 10px 呼吸空间且不小于 0', () => {
    expect(scrollTopForLine({ offsetTop: 120, height: 20 }, 30)).toBe(140);
    expect(scrollTopForLine({ offsetTop: 0, height: 20 }, 2)).toBe(0);
  });
});