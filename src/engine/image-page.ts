/* ============================================================
 * bz-reader · 整页图片章节（engine/image-page.ts）
 *
 * 漫画类 MOBI（KF8 转出来的那种）与图册类 EPUB，每一「页」其实就是一张
 * 整页图：`<div><img …></div>`，全文没有一个字。
 *
 * 双栏时这类章节没法排：一张图不可能拆进两栏，于是它占满第一栏，第二栏
 * 空着——真机上看起来就是「右半边一片白，那页根本没显示」（2026-11-29）。
 * 判定交给这里，视图层据此让图片跨栏居中。
 *
 * 判据刻意保守：**没有正文**且**正好一张图**。带图注、带标题的普通图文
 * 章节、一个章节塞好几张图的图册都不碰——多图跨栏会把分页器算好的页数
 * 撑歪，宁可少认也不要把正常书排坏。
 * ============================================================ */

export interface ImagePageProbe {
  /** 章节 body 的 textContent（图片本身没有文字，图注/标题会在这里出现） */
  text: string;
  /** 章节里的图片数量（img / svg image 合起来数） */
  images: number;
}

/** 这一章是不是「一页就是一张图」 */
export function isImagePage(probe: ImagePageProbe): boolean {
  const images = Number.isFinite(probe.images) ? Math.floor(probe.images) : 0;
  if (images !== 1) return false;
  /* \s 已经覆盖全角空格与 \u00a0；这里再把零宽字符算进去，
     有些转换器会在纯图页里塞一个零宽空格当占位 */
  const text = String(probe.text ?? '').replace(/[\s\u200b-\u200d\ufeff]+/g, '');
  return text === '';
}
