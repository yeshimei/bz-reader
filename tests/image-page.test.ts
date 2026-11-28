import { describe, expect, it } from 'vitest';
import { isImagePage } from '../src/engine/image-page';

/**
 * 整页图片的章节（漫画类 MOBI / 图册类 EPUB）。
 *
 * 真机（2026-11-29）：《人类简史（知识漫画）》每「页」就是一张整页图，
 * 选双栏之后图片只落在第一栏（一栏 387px），右边整栏空着——用户看到的是
 * 「右边那页不显示」。这类章节要按「一页一张图」排：图片跨栏居中。
 *
 * 判据只认「没有正文 + 至少一张图」：带图文的正常章节不动。
 */
describe('pdf/epub 整页图片章节判定', () => {
  it('没有文字、只有一张图 → 是图片页', () => {
    expect(isImagePage({ text: '', images: 1 })).toBe(true);
  });

  it('只有空白（换行 / 空格 / 全角空格）也算没有文字', () => {
    expect(isImagePage({ text: '\n   \n\u3000\u00a0', images: 1 })).toBe(true);
  });

  it('一个章节塞好几张图的不算（多图跨栏会把分页算歪）', () => {
    expect(isImagePage({ text: '', images: 2 })).toBe(false);
  });

  it('有正文的插图章节不算', () => {
    expect(isImagePage({ text: '图 3-1 施工测量示意', images: 1 })).toBe(false);
  });

  it('没有图的空章节不算（空白页不该被当成图片页）', () => {
    expect(isImagePage({ text: '', images: 0 })).toBe(false);
  });

  it('图注里只有数字也算有文字', () => {
    expect(isImagePage({ text: '8', images: 1 })).toBe(false);
  });
});
