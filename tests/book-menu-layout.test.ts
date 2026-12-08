import { describe, expect, it } from 'vitest';
import { bookMenuItems } from '../src/shell/book-menu';
import { bookMenuGroups, placeBookMenu } from '../src/shell/book-menu-layout';

const plain = { done: false, fav: false };

describe('bookMenuGroups · 桌面书卡菜单的四段分组', () => {
  it('普通书按 阅读与内容 / 状态 / 整理 / 移除 分成四段', () => {
    const groups = bookMenuGroups(bookMenuItems(plain));
    expect(groups.map((g) => g.map((i) => i.act))).toEqual([
      ['open', 'detail', 'review', 'enrich', 'export'],
      ['fav', 'done'],
      ['editmeta', 'shelf'],
      ['remove'],
    ]);
  });

  it('文件失联时「重新定位」留在内容段，不单独起一组', () => {
    const groups = bookMenuGroups(bookMenuItems({ ...plain, missing: true }));
    expect(groups.map((g) => g.map((i) => i.act))).toEqual([
      ['open', 'relocate', 'detail', 'review', 'enrich', 'export'],
      ['fav', 'done'],
      ['editmeta', 'shelf'],
      ['remove'],
    ]);
  });

  it('归档书只分「恢复、详情、导出」与「彻底删除」两段', () => {
    const groups = bookMenuGroups(bookMenuItems({ ...plain, archived: true }));
    expect(groups.map((g) => g.map((i) => i.act))).toEqual([
      ['restore', 'detail', 'export'],
      ['purge'],
    ]);
  });

  it('空菜单不会塞进空分组', () => {
    expect(bookMenuGroups([])).toEqual([]);
  });
});

describe('placeBookMenu · 桌面菜单避开视口边缘', () => {
  const viewport = { width: 1405, height: 900 };
  const short = { width: 1405, height: 533 };

  it('右下都放得下时贴着鼠标', () => {
    expect(placeBookMenu({ x: 300, y: 100 }, { width: 312, height: 453 }, viewport)).toEqual({
      left: 300,
      top: 100,
    });
  });

  it('右侧放不下时翻到鼠标左边', () => {
    expect(placeBookMenu({ x: 1200, y: 100 }, { width: 312, height: 453 }, viewport)).toEqual({
      left: 888,
      top: 100,
    });
  });

  it('下方放不下时翻到鼠标上方', () => {
    expect(placeBookMenu({ x: 300, y: 500 }, { width: 312, height: 453 }, viewport)).toEqual({
      left: 300,
      top: 47,
    });
  });

  it('窗口比菜单还矮时从顶部开始，留给内部滚动', () => {
    expect(
      placeBookMenu({ x: 300, y: 300 }, { width: 312, height: 453 }, { width: 800, height: 400 }),
    ).toEqual({ left: 300, top: 8 });
  });

  it('1405×533 下同样贴顶，不把菜单截到视口外', () => {
    expect(placeBookMenu({ x: 300, y: 100 }, { width: 312, height: 453 }, short)).toEqual({
      left: 300,
      top: 8,
    });
  });

  it('鼠标贴在左上角时留出边距', () => {
    expect(placeBookMenu({ x: 2, y: 3 }, { width: 312, height: 453 }, viewport)).toEqual({
      left: 8,
      top: 8,
    });
  });
});
