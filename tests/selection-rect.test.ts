import { describe, expect, it } from 'vitest';
import { selectionCrossesPages, unionClientRects } from '../src/engine/selection-rect';

/**
 * 选区 / 划线可能是多行，贴浮层要用整段的外接矩形：
 *   · 下方贴最后一行的底边，上方贴第一行的顶边；
 *   · 只取第一行会把下面几行盖住。
 * 坐标要按 iframe 在宿主里的位置与缩放换算（分页时 iframe 会被平移/缩放）。
 */
const geom = { left: 10, top: 20, scale: 2 };

const rect = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
  width,
  height,
});

describe('unionClientRects', () => {
  it('多行取外接矩形，并换算到宿主坐标', () => {
    const out = unionClientRects([rect(0, 0, 100, 20), rect(20, 40, 80, 20)], geom);
    expect(out).toEqual({ left: 10, top: 20, width: 200, height: 120 });
  });

  it('单行原样换算', () => {
    const out = unionClientRects([rect(5, 6, 30, 10)], { left: 0, top: 0, scale: 1 });
    expect(out).toEqual({ left: 5, top: 6, width: 30, height: 10 });
  });

  it('没有矩形时返回零矩形（调用方退回兜底位置）', () => {
    expect(unionClientRects([], geom)).toEqual({ left: 0, top: 0, width: 0, height: 0 });
  });
});

describe('selectionCrossesPages', () => {
  const page = 300;

  it('同一页里的多行不算跨页', () => {
    expect(selectionCrossesPages([
      rect(0, 0, 280, 20),
      rect(12, 24, 260, 20),
    ], page)).toBe(false);
  });

  it('一行落在下一页就算跨页', () => {
    expect(selectionCrossesPages([
      rect(0, 0, 280, 20),
      rect(page + 8, 24, 240, 20),
    ], page)).toBe(true);
  });

  it('右边界刚好压在页边界上，仍算前一页', () => {
    expect(selectionCrossesPages([rect(page - 280, 0, 280, 20)], page)).toBe(false);
  });

  it('没有页宽 / 没有矩形时不判跨页', () => {
    expect(selectionCrossesPages([rect(0, 0, 10, 10)], 0)).toBe(false);
    expect(selectionCrossesPages([], page)).toBe(false);
  });
});
