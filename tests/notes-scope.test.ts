import { describe, expect, it } from 'vitest';
import type { ReaderBook } from '../src/data/schema';
import { allMarks, filterMarks, type MarkRow } from '../src/shell/domain';
import { filterBooksByScope } from '../src/ui/cross-search-scope';

/**
 * 笔记页双条件（fb-20261127-qqg-01）与标签筛选（fb-20261127-qqg-06）。
 *
 * 书架笔记搜索要能「先按书圈范围，再在范围里搜想法/划线」；标签筛选和
 * 关键词、颜色、有想法几个条件之间都是「与」的关系。
 */

function mark(id: string, patch: Partial<MarkRow> = {}): MarkRow {
  return {
    id,
    bookId: 'b1',
    bookTitle: '一本测试书',
    bookAuthor: '作者',
    text: `划线 ${id}`,
    comment: '',
    color: 'amber',
    colorLabel: '琥珀',
    css: '#e8b53a',
    chapterTitle: '第一章',
    chapterIndex: 0,
    createdAt: 1,
    cfiRange: `cfi-${id}`,
    tags: [],
    ...patch,
  };
}

describe('filterMarks · 标签筛选', () => {
  const rows = [
    mark('a', { text: '心流是什么', comment: '#对话/父亲视角 我自己的话', tags: ['对话/父亲视角'] }),
    mark('b', { text: '心流与注意力', comment: '#阅读 摘录', tags: ['阅读'] }),
    mark('c', { text: '另一段', comment: '没有标签', tags: [] }),
  ];

  it('点父标签：父级与子级一起出来', () => {
    expect(filterMarks(rows, 'all', '', '对话').map((m) => m.id)).toEqual(['a']);
    expect(filterMarks(rows, 'all', '', '对话/父亲视角').map((m) => m.id)).toEqual(['a']);
  });

  it('标签与关键词是「与」：词只在范围内找', () => {
    expect(filterMarks(rows, 'all', '心流', '对话').map((m) => m.id)).toEqual(['a']);
    expect(filterMarks(rows, 'all', '另一段', '对话')).toEqual([]);
  });

  it('标签与「有想法 / 颜色」也是「与」', () => {
    expect(filterMarks(rows, 'blue', '', '对话')).toEqual([]);
    expect(filterMarks(rows, 'comment', '', '阅读').map((m) => m.id)).toEqual(['b']);
  });

  it('不选标签时不筛标签', () => {
    expect(filterMarks(rows, 'all', '心流').map((m) => m.id)).toEqual(['a', 'b']);
  });
});

describe('笔记页范围 · 书名条件与内容条件同时满足', () => {
  const book = (id: string, title: string, texts: string[]): ReaderBook =>
    ({
      id,
      meta: { title, author: '作者' },
      reading: { position: {}, stats: {} },
      notes: {
        highlights: texts.map((text, i) => ({
          id: `${id}-${i}`,
          text,
          comment: '',
          color: 'amber',
          chapterTitle: '第一章',
          chapterIndex: 0,
          createdAt: i,
          cfiRange: `cfi-${i}`,
        })),
      },
    }) as unknown as ReaderBook;

  const books = [book('b1', '围城', ['心流与注意力', '另一段']), book('b2', '边城', ['心流在这里'])];

  it('范围外的书一条都不出现', () => {
    const inScope = filterBooksByScope(books, { kind: 'books', ids: ['b1'] }, () => []);
    const rows = filterMarks(allMarks(inScope), 'all', '心流');
    expect(rows.map((m) => m.bookTitle)).toEqual(['围城']);
  });

  it('范围与关键词两条都满足才留下', () => {
    const inScope = filterBooksByScope(books, { kind: 'books', ids: ['b1'] }, () => []);
    expect(filterMarks(allMarks(inScope), 'all', '边城')).toEqual([]);
    expect(filterMarks(allMarks(inScope), 'all', '心流').map((m) => m.text)).toEqual(['心流与注意力']);
  });
});
