import { describe, expect, it } from 'vitest';
import { makeBook } from '../src/data/book-repo';
import {
  addBookmark,
  addHighlight,
  bookmarkAt,
  findHighlight,
  removeHighlight,
  removeHighlights,
  savedHighlight,
  setHighlightComment,
  setHighlightKb,
  toggleBookmark,
} from '../src/data/notes';

/** notes() 对缺数组的旧数据要补齐——用裸对象模拟老版本落盘 */
function oldBook() {
  const b = makeBook('书/测试.epub', 'epub');
  b.notes = { highlights: [], excerpts: [], bookmarks: [] };
  return b;
}

describe('划线与镜像摘录（highlight 主本，excerpt 镜像）', () => {
  it('addHighlight 同步出一条同 id 的 excerpt', () => {
    const book = oldBook();
    const h = addHighlight(book, { text: '第一段划线', cfiRange: 'epubcfi(/6/4)' });
    expect(book.notes.highlights).toHaveLength(1);
    expect(book.notes.excerpts).toHaveLength(1);
    expect(book.notes.excerpts[0].id).toBe(h.id);
    expect(book.notes.excerpts[0].text).toBe('第一段划线');
  });

  it('改想法后镜像跟着更新，清空想法镜像也清空', () => {
    const book = oldBook();
    const h = addHighlight(book, { text: '划线', cfiRange: 'cfi' });
    setHighlightComment(book, h.id, '我的想法');
    expect(book.notes.excerpts[0].comment).toBe('我的想法');
    setHighlightComment(book, h.id, '   ');
    expect(book.notes.excerpts[0].comment).toBeUndefined();
    expect(book.notes.highlights[0].comment).toBeUndefined();
  });

  it('删划线删掉一对（bz 侧想法数读 excerpts，漏删就是幽灵计数）', () => {
    const book = oldBook();
    const h = addHighlight(book, { text: '划线', cfiRange: 'cfi' });
    expect(removeHighlight(book, h.id)).toBe(true);
    expect(book.notes.highlights).toHaveLength(0);
    expect(book.notes.excerpts).toHaveLength(0);
    expect(removeHighlight(book, h.id)).toBe(false);
  });

  it('findHighlight 认 id 也认 cfiRange（点划线走 cfi，侧栏删除走 id）', () => {
    const book = oldBook();
    const h = addHighlight(book, { text: '划线', cfiRange: 'epubcfi(/6/8)' });
    expect(findHighlight(book, h.id)?.text).toBe('划线');
    expect(findHighlight(book, 'epubcfi(/6/8)')?.id).toBe(h.id);
  });

  it('文本超长截断到 5000，别把 JSON 撑爆', () => {
    const book = oldBook();
    const h = addHighlight(book, { text: '字'.repeat(6000), cfiRange: 'cfi' });
    expect(h.text.length).toBe(5000);
  });

  it('书签开关：同 CFI 再点一次是移除', () => {
    const book = oldBook();
    const input = { cfi: 'epubcfi(/6/4!page1)', percent: 0.5 };
    const added = toggleBookmark(book, input);
    expect(added).toBeDefined();
    expect(bookmarkAt(book, input.cfi)).toBeDefined();
    const removed = toggleBookmark(book, input);
    expect(removed).toBeUndefined();
    expect(bookmarkAt(book, input.cfi)).toBeUndefined();
  });

  it('addBookmark 的 percent 夹在 0..1', () => {
    const book = oldBook();
    expect(addBookmark(book, { cfi: 'c', percent: 3 }).percent).toBe(1);
    expect(addBookmark(book, { cfi: 'c', percent: -1 }).percent).toBe(0);
  });
});

/**
 * 知识盒双链（2026-11-08）：**单独一格，不写进想法**。
 *
 * 以前存完名词会把 `[[文献/心流|心流]]` 追加到 comment 里——用户一改想法就可能
 * 把它删掉，界面上也只是纯文本。现在它住在划线自己的 `kb` 数组里，想法保持干净。
 */
describe('知识盒链接', () => {
  const link = (kind: 'term' | 'passage', path: string, at = 10) => ({ kind, path, at });

  it('写进 kb，不动想法', () => {
    const book = oldBook();
    const h = addHighlight(book, { text: '划线', cfiRange: 'cfi' });
    setHighlightComment(book, h.id, '我的想法');
    expect(setHighlightKb(book, h.id, link('term', '文献/心流.md'))).toBe(true);
    const got = findHighlight(book, h.id);
    expect(got?.kb).toEqual([link('term', '文献/心流.md')]);
    expect(got?.comment).toBe('我的想法');
  });

  it('名词与段落并列，各自独立', () => {
    const book = oldBook();
    const h = addHighlight(book, { text: '划线', cfiRange: 'cfi' });
    setHighlightKb(book, h.id, link('term', '文献/心流.md'));
    setHighlightKb(book, h.id, link('passage', '文献/注意力.md', 20));
    expect(findHighlight(book, h.id)?.kb?.map((x) => x.kind)).toEqual(['term', 'passage']);
  });

  it('同类型再存是替换（笔记改名不留旧链接）', () => {
    const book = oldBook();
    const h = addHighlight(book, { text: '划线', cfiRange: 'cfi' });
    setHighlightKb(book, h.id, link('term', '文献/心流.md', 1));
    setHighlightKb(book, h.id, link('term', '文献/心流（新版）.md', 2));
    expect(findHighlight(book, h.id)?.kb).toHaveLength(1);
    expect(findHighlight(book, h.id)?.kb?.[0].path).toBe('文献/心流（新版）.md');
  });

  it('空路径不写、未知 id 返回 false', () => {
    const book = oldBook();
    const h = addHighlight(book, { text: '划线', cfiRange: 'cfi' });
    expect(setHighlightKb(book, h.id, link('term', '   '))).toBe(true);
    expect(findHighlight(book, h.id)?.kb ?? []).toEqual([]);
    expect(setHighlightKb(book, 'nope', link('term', '文献/心流.md'))).toBe(false);
  });

  it('改知识盒链接不碰镜像摘录里的想法', () => {
    const book = oldBook();
    const h = addHighlight(book, { text: '划线', cfiRange: 'cfi' });
    setHighlightComment(book, h.id, '想法');
    setHighlightKb(book, h.id, link('term', '文献/心流.md'));
    expect(book.notes.excerpts[0].comment).toBe('想法');
  });
});

describe('批量删除（标注多选的操作面）', () => {
  it('一次删多条，镜像 excerpt 一起删，返回真实删除条数', () => {
    const book = oldBook();
    const a = addHighlight(book, { text: 'a', cfiRange: 'c1' });
    const b = addHighlight(book, { text: 'b', cfiRange: 'c2' });
    const c = addHighlight(book, { text: 'c', cfiRange: 'c3' });
    expect(removeHighlights(book, new Set([a.id, c.id]))).toBe(2);
    expect(book.notes.highlights.map((x) => x.id)).toEqual([b.id]);
    expect(book.notes.excerpts.map((x) => x.id)).toEqual([b.id]);
  });

  it('不存在的 id 不计数；空集合什么都不做', () => {
    const book = oldBook();
    addHighlight(book, { text: 'a', cfiRange: 'c1' });
    expect(removeHighlights(book, new Set(['nope']))).toBe(0);
    expect(removeHighlights(book, new Set())).toBe(0);
    expect(book.notes.highlights).toHaveLength(1);
  });

  it('删掉后书的 updatedAt 前进（外部合并按它取新的那份）', () => {
    const book = oldBook();
    book.updatedAt = 1;
    const a = addHighlight(book, { text: 'a', cfiRange: 'c1' });
    book.updatedAt = 1;
    removeHighlights(book, new Set([a.id]));
    expect(book.updatedAt).toBeGreaterThan(1);
  });
});

/**
 * 划词入口认哪条线（2026-11-30）：`marked` 与按 CFI 兜底合成一处。
 *
 * reader-view 的划词条与 overlay 里那条工具条共用它——两边判据一旦分叉，
 * 「刚存完再选中同一段」就会一边写「查看」、另一边还写「存为」。
 */
describe('savedHighlight · 划词入口认哪条线', () => {
  it('给了 marked 就直接用它，不再按 CFI 找', () => {
    const book = oldBook();
    const h = addHighlight(book, { text: '划线', cfiRange: 'cfi-a' });
    expect(savedHighlight(book, h, 'cfi-b')).toBe(h);
  });

  it('没有 marked 时按 CFI 找回同一条', () => {
    const book = oldBook();
    const h = addHighlight(book, { text: '划线', cfiRange: 'cfi-a' });
    expect(savedHighlight(book, undefined, 'cfi-a')?.id).toBe(h.id);
  });

  it('两样都对不上就是空（按钮照旧写「存为」）', () => {
    const book = oldBook();
    addHighlight(book, { text: '划线', cfiRange: 'cfi-a' });
    expect(savedHighlight(book, undefined, 'cfi-x')).toBeUndefined();
    expect(savedHighlight(book, undefined, '')).toBeUndefined();
    expect(savedHighlight(undefined, undefined, 'cfi-a')).toBeUndefined();
  });
});
