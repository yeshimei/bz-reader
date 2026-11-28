import { describe, expect, it } from 'vitest';
import { pagesToEvict } from '../src/engine/pdf/page-cache';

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
