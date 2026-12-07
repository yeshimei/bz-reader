/* ============================================================
 * bz-reader · PDF 暗色模式（data/pdf-dark.ts）
 *
 * 用户要的是「PDF 也能在深色主题下看」，不是给 PDF 重新排版：
 * 页面还是原样渲染，只给画布盖一层 CSS 滤镜（反色 + 色相回正 + 亮度）。
 *
 * 三档放在这里而不是视图里：设置页、偏好归一化、PDF 视图三处都要认同一
 * 套值，写在视图里迟早会分叉。
 * ============================================================ */

/** 跟随主题 / 强制开 / 强制关 */
export type PdfDarkMode = 'auto' | 'on' | 'off';

/**
 * 明暗程度（%）：100 = 反色后的标准暗色，30 = 压到很暗。
 *
 * 下限不给 0：`brightness(0)` 是一块纯黑，页面直接看不见了；
 * 想完全不要暗色应该去关开关，而不是把亮度拖到底。
 */
export const PDF_DARK_DIM_RANGE = { min: 30, max: 100, step: 5 } as const;

/** 白名单归一：不认识的档位一律「跟随主题」，老数据升级后行为最接近原样 */
export function normalizePdfDark(value: unknown): PdfDarkMode {
  return value === 'on' || value === 'off' ? value : 'auto';
}

/** 明暗值夹进范围并取整；脏值回默认 100 */
export function normalizePdfDarkDim(value: unknown): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : PDF_DARK_DIM_RANGE.max;
  return Math.round(Math.min(PDF_DARK_DIM_RANGE.max, Math.max(PDF_DARK_DIM_RANGE.min, n)));
}

/**
 * 明暗滑块 → 滤镜里的 brightness。
 *
 * 100% 时必须是 1（不能再往下压），否则「默认暗色」会比用户预期的更暗；
 * 30% 时 0.72 左右——还能看清字，只是不刺眼。
 */
export function pdfDarkBrightness(dim: number): number {
  const v = normalizePdfDarkDim(dim);
  return Math.round((0.6 + 0.4 * (v / 100)) * 100) / 100;
}

/**
 * 明暗滑块 → 滤镜里的 contrast（2026-12-07 增强项）。
 *
 * 只压亮度会让页面发灰、字发虚；对比度跟着往下收一点，低亮度下字仍立得住。
 * 100% 时是 1（标准暗色不改变对比度），30% 时约 0.9。
 */
export function pdfDarkContrast(dim: number): number {
  const v = normalizePdfDarkDim(dim);
  return Math.round((0.85 + 0.15 * (v / 100)) * 100) / 100;
}

/** PDF 画布上的滤镜字符串（两个边界值见上面两个函数的注释） */
export function pdfDarkFilter(dim: number): string {
  return `invert(1) hue-rotate(180deg) brightness(${pdfDarkBrightness(dim)}) contrast(${pdfDarkContrast(dim)})`;
}
