import { describe, expect, it } from 'vitest';
import { keepForTrim, pagesToEvict } from '../src/engine/pdf/page-cache';

/**
 * 页面代理缓存淘汰。
 *
 * `order` 是访问顺序（老的在前），`keep` 是当前屏及预加载页，`max` 是允许
 * 保留的页数上限。返回要 cleanup 掉的页号：淘汰后剩余不超过 max，且
 * keep 里的一个都不能动。
 */
describe('pdf 页面代理缓存', () => {
  it('按最久未用淘汰，保留当前屏', () => {
    expect(pagesToEvict([1, 2, 3, 4, 5], new Set([4, 5]), 3)).toEqual([1, 2]);
  });

  it('没超上限不淘汰', () => {
    expect(pagesToEvict([1, 2, 3], new Set([3]), 3)).toEqual([]);
  });

  it('keep 超过上限时也一页都不淘汰', () => {
    expect(pagesToEvict([1, 2, 3, 4, 5], new Set([1, 2, 3, 4, 5]), 2)).toEqual([]);
  });

  it('重复页号只算一次', () => {
    expect(pagesToEvict([1, 1, 2, 3, 4], new Set([4]), 2)).toEqual([1, 2]);
  });
});

/**
 * `trim()` 的保留集合。
 *
 * 真机白页回归（2026-11-29）：双页并排翻到第 20 页时，`current` 因行高缓存
 * 过期还停在 8，keep 算成 7–9，屏上的 18–21 全被当成远端页 release 掉，
 * 左边那页当场变白。所以「屏上的页」必须自己进 keep，不能只靠 current。
 */
describe('pdf 渲染保留集合', () => {
  it('屏上的页即使不在 current 附近也要保留', () => {
    const keep = keepForTrim(8, 1, [7, 8, 9, 18, 19, 20, 21], (p) => p >= 18);
    expect([...keep].sort((a, b) => a - b)).toEqual([7, 8, 9, 18, 19, 20, 21]);
  });

  it('屏外且不在 current 附近的页不保留', () => {
    const keep = keepForTrim(8, 1, [7, 8, 9, 18, 19], () => false);
    expect([...keep].sort((a, b) => a - b)).toEqual([7, 8, 9]);
  });

  it('首页附近不下溢出到 0 或负数', () => {
    const keep = keepForTrim(1, 2, [1, 2, 3], () => false);
    expect([...keep].sort((a, b) => a - b)).toEqual([1, 2, 3]);
  });

  it('还没渲染的页不因 isOnScreen 被塞进 keep', () => {
    const keep = keepForTrim(5, 1, [4, 5], (p) => p === 12);
    expect([...keep].sort((a, b) => a - b)).toEqual([4, 5, 6]);
  });
});

