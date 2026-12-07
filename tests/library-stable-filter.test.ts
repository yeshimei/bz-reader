import { describe, expect, it } from 'vitest';
import type { BookRow } from '../src/shell/adapt';
import { DEFAULT_SHELL_STATE } from '../src/shell/state';
import { viewLibrary } from '../src/shell/render/study';

/**
 * 筛选分类时，分类条与「继续阅读」不跟着筛选结果缩水（2026-12-07）。
 *
 * 真机：选中「人物传记」后「未分类」那格消失，用户回不到未分类的书。
 * 继续阅读卡也在筛选结果为空时整块不见了——但用户要的是「最近读的那本」
 * 还在原位。
 *
 * 口径：
 *   · 分类条按全量书（allRows）算，筛选只决定下面的书卡列表；
 *   · 继续阅读也按全量算，保持全库最近阅读的那本。
 */

function row(patch: Partial<BookRow> = {}): BookRow {
  return {
    id: 'b1',
    title: '红楼梦',
    author: '曹雪芹',
    percent: 8,
    status: 'reading',
    fav: false,
    minutes: 12,
    lastText: '今天',
    lastTs: 1,
    shelf: '',
    shelves: [],
    format: 'EPUB',
    coverUrl: null,
    bg: '#4a3a28',
    fg: '#e9dcc3',
    glyph: '红',
    chapterTitle: '第一回',
    noteCount: 0,
    missing: false,
    clip: false,
    archived: false,
    ...patch,
  };
}

function book(id: string, title: string, shelf: string, lastTs: number, status: BookRow['status'] = 'done'): BookRow {
  return row({
    id,
    title,
    shelf,
    shelves: shelf ? [shelf] : [],
    lastTs,
    status,
    percent: status === 'reading' ? 40 : 100,
  });
}

function render(rows: BookRow[], allRows: BookRow[], libShelf: string): string {
  return viewLibrary({
    rows,
    allRows,
    total: allRows.length,
    state: { ...DEFAULT_SHELL_STATE, libShelf },
    libraryKey: 'k',
  });
}

describe('选中分类时，分类条保持全量', () => {
  const all = [
    book('a', '苏东坡传', '人物传记', 3),
    book('b', '浮生六记', '生活随笔', 2),
    book('c', '一本没归类的书', '', 1),
  ];

  it('选中「人物传记」后，「生活随笔」与「未分类」都还在', () => {
    const shown = all.filter((b) => b.shelves.includes('人物传记'));
    const out = render(shown, all, '人物传记');
    expect(out).toContain('data-v="人物传记"');
    expect(out).toContain('data-v="生活随笔"');
    expect(out).toContain('data-v="未分类"');
  });

  it('选中的分类没有书时，分类条也不收走', () => {
    const out = render([], all, '不存在的分类');
    expect(out).toContain('data-v="人物传记"');
    expect(out).toContain('data-v="生活随笔"');
    expect(out).toContain('data-v="未分类"');
  });
});

describe('筛选时继续阅读保持全库最近阅读', () => {
  const all = [
    book('recent', '在读书', '生活随笔', 30, 'reading'),
    book('old', '传记书', '人物传记', 1),
  ];

  it('筛选结果为空也保留继续阅读卡，显示全库最近阅读那本', () => {
    const out = render([], all, '人物传记');
    expect(out).toContain('bzs-cont2');
    expect(out).toContain('在读书');
  });

  it('筛选结果有书时，继续阅读仍是全库最近阅读那本', () => {
    const shown = all.filter((b) => b.shelves.includes('人物传记'));
    const out = render(shown, all, '人物传记');
    expect(out).toContain('bzs-cont2');
    expect(out).toContain('在读书');
  });
});
