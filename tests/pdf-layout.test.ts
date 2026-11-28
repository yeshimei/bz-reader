import { describe, expect, it } from 'vitest';
import { centeredScrollLeft, pdfRowGroups, spreadRowBounds, pageAtRow, offsetsStale, pageLabel, pageStep, rowStartIndex, screenRange, turnPage } from '../src/engine/pdf/layout';
import { boxSizeFor } from '../src/engine/pdf/view';

describe('pdf layout · 行首与页码', () => {
  it('单栏时 offsetTop 严格递增，查到哪页就是哪页', () => {
    const offsets = [0, 800, 1600, 2400];
    expect(pageAtRow(offsets, 0)).toBe(1);
    expect(pageAtRow(offsets, 799)).toBe(1);
    expect(pageAtRow(offsets, 1600)).toBe(3);
    expect(pageAtRow(offsets, 99999)).toBe(4);
  });

  it('双页并排时同行两页 offsetTop 相同，页码要报行首那页', () => {
    /* 1 | 2-3 | 4-5：第 1 页占一行，之后两页一行 */
    const offsets = [0, 800, 800, 1600, 1600, 2400];
    expect(pageAtRow(offsets, 810)).toBe(2);
    expect(pageAtRow(offsets, 1600)).toBe(4);
    expect(pageAtRow(offsets, 1700)).toBe(4);
  });

  it('同行 offsetTop 差 1px（边框/取整）仍算同一行', () => {
    const offsets = [0, 800, 801, 1600];
    expect(pageAtRow(offsets, 900)).toBe(2);
    expect(rowStartIndex(offsets, 2)).toBe(1);
  });

  it('空数组兜底返回第 1 页，不抛错', () => {
    expect(pageAtRow([], 100)).toBe(1);
    expect(rowStartIndex([], 5)).toBe(0);
  });

  it('screenRange：单栏一页，双页给区间，封面只有自己', () => {
    expect(screenRange(7, 100, false)).toEqual({ from: 7, to: 7 });
    expect(screenRange(7, 100, true)).toEqual({ from: 6, to: 7 });
    expect(screenRange(1, 100, true)).toEqual({ from: 1, to: 1 });
    expect(screenRange(100, 100, true)).toEqual({ from: 100, to: 100 });
  });

  it('pageLabel 用数字区间，不依赖语言', () => {
    expect(pageLabel(7, 278, false)).toBe('7 / 278');
    expect(pageLabel(7, 278, true)).toBe('6–7 / 278');
    expect(pageLabel(1, 24, true)).toBe('1 / 24');
  });

  it('pageStep 只区分单栏与双页', () => {
    expect(pageStep(true)).toBe(2);
    expect(pageStep(false)).toBe(1);
  });
});

describe('pdf layout · 按屏翻页', () => {
  it('单栏就是前后一页，到头夹紧', () => {
    expect(turnPage(3, 10, 1, false)).toBe(4);
    expect(turnPage(3, 10, -1, false)).toBe(2);
    expect(turnPage(10, 10, 1, false)).toBe(10);
    expect(turnPage(1, 10, -1, false)).toBe(1);
  });

  it('双页：封面单独一行，1 → 2 只走一页', () => {
    expect(turnPage(1, 24, 1, true)).toBe(2);
  });

  it('双页往后：2 → 4、3 → 4、4 → 6、5 → 6', () => {
    expect(turnPage(2, 24, 1, true)).toBe(4);
    expect(turnPage(3, 24, 1, true)).toBe(4);
    expect(turnPage(4, 24, 1, true)).toBe(6);
    expect(turnPage(5, 24, 1, true)).toBe(6);
  });

  it('双页往前：2 → 1、3 → 2、4 → 2、5 → 4', () => {
    expect(turnPage(2, 24, -1, true)).toBe(1);
    expect(turnPage(3, 24, -1, true)).toBe(2);
    expect(turnPage(4, 24, -1, true)).toBe(2);
    expect(turnPage(5, 24, -1, true)).toBe(4);
  });

  it('双页到末尾夹紧，不会翻出页外', () => {
    expect(turnPage(23, 24, 1, true)).toBe(24);
    expect(turnPage(24, 24, 1, true)).toBe(24);
  });

  it('总页数 1 时怎么翻都是第 1 页', () => {
    expect(turnPage(1, 1, 1, true)).toBe(1);
    expect(turnPage(1, 1, -1, false)).toBe(1);
  });
});

describe('pdf layout · 旋转后的页框尺寸（问题 #2）', () => {
  const RAW = { width: 600, height: 800 };

  it('0 / 180 度不变', () => {
    expect(boxSizeFor(RAW, 0)).toEqual({ width: 600, height: 800 });
    expect(boxSizeFor(RAW, 180)).toEqual({ width: 600, height: 800 });
  });

  it('90 / 270 度交换宽高', () => {
    expect(boxSizeFor(RAW, 90)).toEqual({ width: 800, height: 600 });
    expect(boxSizeFor(RAW, 270)).toEqual({ width: 800, height: 600 });
  });

  it('负角度归一到等效正角度：-90 ≡ 270（交换）、-180 ≡ 0（不变）', () => {
    expect(boxSizeFor(RAW, -90)).toEqual({ width: 800, height: 600 });
    expect(boxSizeFor(RAW, -180)).toEqual({ width: 600, height: 800 });
  });

  it('360 及 450 归一到 0 / 90', () => {
    expect(boxSizeFor(RAW, 360)).toEqual({ width: 600, height: 800 });
    expect(boxSizeFor(RAW, 450)).toEqual({ width: 800, height: 600 });
  });

  it('不修改入参（原始尺寸继续由 this.sizes[] 持有）', () => {
    const src = { width: 600, height: 800 };
    boxSizeFor(src, 90);
    expect(src).toEqual({ width: 600, height: 800 });
  });
});

/* 问题 #3：零页 / 残缺到没有页的 PDF 打开是一块空白。
 * 修复在 view.ts 的 mount() 顶部：`if (this.numPages === 0) throw new Error('这本 PDF 没有任何页面')`。
 * 它不是纯函数，且 mount() 会建 DOM、依赖 PdfDocument / pdf.js，node 环境里不好单测；
 * 按 team-lead 约定此处靠真机冒烟：用一本空 PDF（numPages === 0）在 reader-view 里打开，
 * 应看到「打不开」错误页显示「这本 PDF 没有任何页面」，而不是一片空白。 */

/* 真机白页回归（2026-11-29）：双页并排后行高从一页一行变成两页一行，
 * 缓存里的 offsetTop 却没跟着变（1003 → 实际 500），滚动按旧行高算页号，
 * `current` 落后半本书，trim() 把屏上的页当远端页清掉。视图层在每次滚动
 * 同步前拿「当前页元素的实际 offsetTop」比一格，对不上就重算整份缓存。 */
describe('pdf layout · offsetTop 缓存是否过期', () => {
  const cached = [12, 500, 500, 988, 988, 1476];

  it('与当前页的实际位置一致就不重算', () => {
    expect(offsetsStale(cached, 1, 500)).toBe(false);
    expect(offsetsStale(cached, 0, 12)).toBe(false);
  });

  it('差一两个像素（边框取整）仍算没变', () => {
    expect(offsetsStale(cached, 1, 501)).toBe(false);
    expect(offsetsStale(cached, 1, 502)).toBe(true);
  });

  it('双页换排后差出一整行就重算', () => {
    expect(offsetsStale(cached, 1, 1003)).toBe(true);
  });

  it('下标越界（页骨架重建过）也算过期', () => {
    expect(offsetsStale(cached, 99, 0)).toBe(true);
    expect(offsetsStale([], 0, 0)).toBe(true);
  });
});

/* 真机回归（2026-11-29）：《烙印战士 27》双页放大到 67% 后，当前页左边缘在
 * 滚动坐标 656px、视口宽 668px，但 scrollLeft 还停在 0——用户看到的是一大片
 * 空白加半张图，也就是「放大后往右偏移」。applyScale 原本只恢复纵向位置，
 * 横向必须同步把当前页居中。 */
describe('pdf layout · 缩放后的横向居中', () => {
  it('把当前页移到视口中间', () => {
    expect(centeredScrollLeft(656, 657, 668)).toBe(651);
  });

  it('内容已经比视口窄时回到最左（不产生负 scrollLeft）', () => {
    expect(centeredScrollLeft(196, 196, 788)).toBe(0);
    expect(centeredScrollLeft(0, 400, 800)).toBe(0);
  });

  it('内容正好等于视口时不动', () => {
    expect(centeredScrollLeft(120, 800, 800)).toBe(120);
  });

  it('坏尺寸不猜：回落到 0', () => {
    expect(centeredScrollLeft(100, 0, 800)).toBe(0);
    expect(centeredScrollLeft(100, 200, 0)).toBe(0);
    expect(centeredScrollLeft(NaN, 200, 800)).toBe(0);
  });
});

/* 真机二次回归（2026-11-29，35%）：只居中当前页时，双页整行仍被宽栅格轨道
 * 推到右边——左页在内容坐标 284、右页在 568，各宽 284，视口 805，居中当前页
 * 只能滚 24px，整行左边仍空 260px。要拿同一行所有页的合并边界居中。 */
describe('pdf layout · 双页整行横向边界', () => {
  it('同一行两页取合并边界', () => {
    expect(
      spreadRowBounds(
        [
          { top: 10, left: 284, width: 284 },
          { top: 10, left: 568, width: 284 },
          { top: 830, left: 284, width: 284 },
        ],
        10,
      ),
    ).toEqual({ left: 284, width: 568 });
  });

  it('一行只有一页时按那一页算', () => {
    expect(spreadRowBounds([{ top: 0, left: 300, width: 500 }], 0)).toEqual({
      left: 300,
      width: 500,
    });
  });

  it('页顶差在容差内仍算同一行', () => {
    expect(
      spreadRowBounds(
        [
          { top: 10, left: 100, width: 200 },
          { top: 11, left: 300, width: 200 },
        ],
        10,
        2,
      ),
    ).toEqual({ left: 100, width: 400 });
  });

  it('找不到同一行时返回 null', () => {
    expect(spreadRowBounds([{ top: 100, left: 0, width: 100 }], 0)).toBeNull();
    expect(spreadRowBounds([], 0)).toBeNull();
  });
});

describe('pdf layout · 页面分行容器', () => {
  it('单页模式每页一行', () => {
    expect(pdfRowGroups(3, false)).toEqual([[1], [2], [3]]);
  });

  it('双页模式封面独占一行，后面两页一行', () => {
    expect(pdfRowGroups(6, true)).toEqual([[1], [2, 3], [4, 5], [6]]);
  });

  it('页数不足或非法时给出空列表', () => {
    expect(pdfRowGroups(0, false)).toEqual([]);
    expect(pdfRowGroups(NaN, true)).toEqual([]);
  });
});
