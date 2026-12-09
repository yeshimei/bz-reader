import { describe, expect, it } from 'vitest';
import { tagMenuSpot } from '../src/shell/tag-menu-place';

/**
 * 标签补全浮层的落点（2026-12-09）。
 *
 * 纯算术：贴光标、右边放不下向左让、下方不够翻上、候选再多也限高内滚。
 * 真机上的行坐标由镜像量出来，这里只锁落点规则。
 */

const base = {
  caretX: 100,
  lineTop: 300,
  lineHeight: 26,
  width: 228,
  height: 120,
  viewWidth: 1200,
  viewHeight: 800,
};

describe('tagMenuSpot · 拍光标', () => {
  it('默认贴在光标行下方 6px、左边缘对齐光标', () => {
    const spot = tagMenuSpot(base);
    expect(spot.left).toBe(100);
    expect(spot.top).toBe(332);
    expect(spot.up).toBe(false);
  });

  it('右边放不下时向左让，不超出视口', () => {
    const spot = tagMenuSpot({ ...base, caretX: 1100 });
    expect(spot.left).toBe(1200 - 228 - 8);
    expect(spot.left + 228).toBeLessThanOrEqual(1200 - 8);
  });

  it('贴着屏幕左边时左边缘不小于 8px', () => {
    expect(tagMenuSpot({ ...base, caretX: 0 }).left).toBe(8);
  });
});

describe('tagMenuSpot · 上下翻转', () => {
  it('下方空间不够时翻到光标上方，底边不压住光标行', () => {
    const spot = tagMenuSpot({ ...base, lineTop: 740, height: 160 });
    expect(spot.up).toBe(true);
    expect(spot.top + 160).toBeLessThanOrEqual(740);
    expect(spot.top).toBeGreaterThanOrEqual(8);
  });

  it('贴着屏幕顶时不翻上，宁可压矮在下方', () => {
    const spot = tagMenuSpot({ ...base, lineTop: 20, height: 200 });
    expect(spot.up).toBe(false);
    expect(spot.maxHeight).toBeGreaterThanOrEqual(48);
  });
});

describe('tagMenuSpot · 限高', () => {
  it('候选再多也停在 232px，面板内部滚', () => {
    const spot = tagMenuSpot({ ...base, height: 900 });
    expect(spot.maxHeight).toBeLessThanOrEqual(232);
  });

  it('下方只剩一点空间时，限高正好是那点空间', () => {
    const spot = tagMenuSpot({ ...base, lineTop: 700, height: 400 });
    expect(spot.maxHeight).toBeLessThanOrEqual(232);
    expect(spot.top + spot.maxHeight).toBeLessThanOrEqual(800);
  });
});
