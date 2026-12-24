import { describe, expect, it } from 'vitest';
import { SmallImageCache } from '../src/engine/pdf/small-cache';

const img = (tag: string) => ({ blob: new Blob([tag]), width: 10, height: 20 });

describe('PDF 小图 LRU 缓存', () => {
  it('命中返回缓存并把它挪成最近使用', () => {
    const cache = new SmallImageCache(2);
    expect(cache.get('a')).toBeNull();
    cache.set('a', img('a'));
    cache.set('b', img('b'));
    expect(cache.get('a')?.width).toBe(10);
    cache.set('c', img('c'));
    /* a 刚被访问过 → 淘汰 b */
    expect(cache.size).toBe(2);
    expect(cache.get('a')).toBeTruthy();
    expect(cache.get('b')).toBeNull();
    expect(cache.get('c')).toBeTruthy();
  });

  it('同 key 覆盖算最近使用，不会重复占位', () => {
    const cache = new SmallImageCache(2);
    cache.set('a', img('1'));
    cache.set('b', img('2'));
    cache.set('a', img('3'));
    expect(cache.size).toBe(2);
    cache.set('c', img('4'));
    expect(cache.get('a')).toBeTruthy();
    expect(cache.get('b')).toBeNull();
  });

  it('clear 清空；无上限或非法上限按至少 1 条处理', () => {
    const cache = new SmallImageCache(12);
    cache.set('a', img('a'));
    cache.clear();
    expect(cache.size).toBe(0);
    expect(cache.get('a')).toBeNull();

    const zero = new SmallImageCache(0);
    zero.set('a', img('a'));
    zero.set('b', img('b'));
    expect(zero.size).toBe(1);
    expect(zero.get('b')).toBeTruthy();

    const bad = new SmallImageCache(Number.NaN);
    bad.set('a', img('a'));
    bad.set('b', img('b'));
    expect(bad.size).toBe(1);
  });

  it('默认容量 12：塞 13 条淘汰最早那条', () => {
    const cache = new SmallImageCache();
    for (let i = 0; i < 13; i += 1) cache.set(`k${i}`, img(String(i)));
    expect(cache.size).toBe(12);
    expect(cache.get('k0')).toBeNull();
    expect(cache.get('k1')).toBeTruthy();
    expect(cache.get('k12')).toBeTruthy();
  });
});