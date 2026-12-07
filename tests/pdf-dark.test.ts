import { describe, expect, it } from 'vitest';
import {
  PDF_DARK_DIM_RANGE,
  normalizePdfDark,
  normalizePdfDarkDim,
  pdfDarkBrightness,
  pdfDarkContrast,
  pdfDarkFilter,
} from '../src/data/pdf-dark';
import { DEFAULT_PREFS, normalizePrefs } from '../src/data/prefs';

/**
 * PDF 暗色模式（fb-20261128-qqc-01）。
 *
 * 用户要两件事：PDF 能变暗（跟主题走或手动开），明暗程度能自己调。
 * 反色用 CSS 滤镜，纯函数只负责把「档位 + 明暗」变成稳定的参数。
 */

describe('PDF 暗色 · 三档', () => {
  it('默认跟随主题：深色自动开、浅色不变', () => {
    expect(DEFAULT_PREFS.pdfDark).toBe('auto');
    expect(normalizePrefs({}).pdfDark).toBe('auto');
  });

  it('三档都认，脏值回落跟随主题', () => {
    expect(normalizePdfDark('on')).toBe('on');
    expect(normalizePdfDark('off')).toBe('off');
    expect(normalizePdfDark('auto')).toBe('auto');
    expect(normalizePdfDark('dark')).toBe('auto');
    expect(normalizePdfDark(undefined)).toBe('auto');
  });
});

describe('PDF 暗色 · 明暗程度', () => {
  it('默认 100%（标准暗色）', () => {
    expect(DEFAULT_PREFS.pdfDarkDim).toBe(100);
    expect(normalizePrefs({}).pdfDarkDim).toBe(100);
  });

  it('夹在 30～100 之间并取整', () => {
    expect(PDF_DARK_DIM_RANGE).toEqual({ min: 30, max: 100, step: 5 });
    expect(normalizePdfDarkDim(50)).toBe(50);
    expect(normalizePdfDarkDim(0)).toBe(30);
    expect(normalizePdfDarkDim(999)).toBe(100);
    expect(normalizePdfDarkDim(57.4)).toBe(57);
    expect(normalizePdfDarkDim('nope')).toBe(100);
  });

  it('亮度随滑块走：100% 保持原亮度，调低就压暗', () => {
    expect(pdfDarkBrightness(100)).toBe(1);
    expect(pdfDarkBrightness(30)).toBeCloseTo(0.72, 2);
    expect(pdfDarkBrightness(65)).toBeCloseTo(0.86, 2);
  });

  it('滤镜字符串是反色 + 色相回正 + 亮度 + 对比度', () => {
    expect(pdfDarkFilter(100)).toBe('invert(1) hue-rotate(180deg) brightness(1) contrast(1)');
    expect(pdfDarkFilter(30)).toBe('invert(1) hue-rotate(180deg) brightness(0.72) contrast(0.9)');
  });

  it('暗色对比度随滑块收一点，100% 时保持原样', () => {
    expect(pdfDarkContrast(100)).toBe(1);
    expect(pdfDarkContrast(50)).toBeCloseTo(0.93, 2);
    expect(pdfDarkContrast(30)).toBeCloseTo(0.9, 2);
  });
});
