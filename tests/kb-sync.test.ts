import { describe, expect, it } from 'vitest';
import { makeBook } from '../src/data/book-repo';
import { addBookmark, addHighlight } from '../src/data/notes';
import { buildKbNote, KB_SYNC_DIR, kbNotePath } from '../src/data/kb-sync';

/** 一本有划线、想法、书签的书：书签是「不该进知识库」的那一类 */
function bookWithNotes() {
  const book = makeBook('书/围城.epub', 'epub');
  book.meta.title = '围城';
  book.meta.author = '钱锺书';
  addHighlight(book, { text: '婚姻是一座围城', cfiRange: 'c1', chapterIndex: 0, chapterTitle: '第一章' });
  addHighlight(book, {
    text: '城外的人想进去',
    cfiRange: 'c2',
    chapterIndex: 0,
    chapterTitle: '第一章',
    comment: '这句话说的其实是职业',
  });
  addHighlight(book, { text: '第二章的划线', cfiRange: 'c3', chapterIndex: 1, chapterTitle: '第二章' });
  addBookmark(book, { cfi: 'm1', percent: 0.42, chapterTitle: '第二章' });
  return book;
}

describe('知识库同步笔记', () => {
  it('落点固定在 bz-reader/kb 下，不跟导出目录走', () => {
    const book = bookWithNotes();
    expect(kbNotePath(book)).toBe(`${KB_SYNC_DIR}/围城.md`);
  });

  it('只收划线与想法，书签不进知识库', () => {
    const note = buildKbNote(bookWithNotes());
    expect(note).not.toBeNull();
    const text = note!.text;
    expect(text).toContain('婚姻是一座围城');
    expect(text).toContain('这句话说的其实是职业');
    expect(text).toContain('第二章的划线');
    /* 书签的锚点与百分比都不该出现：它没有被向量化的价值 */
    expect(text).not.toContain('42%');
    expect(text).not.toContain('书签');
  });

  it('想法跟着它那条划线走，不单独成段', () => {
    const text = buildKbNote(bookWithNotes())!.text;
    const seg = text.slice(text.indexOf('城外的人想进去'), text.indexOf('城外的人想进去') + 120);
    expect(seg).toContain('这句话说的其实是职业');
  });

  it('frontmatter 带 bookId 与类型，换设备也能认出是哪本书', () => {
    const book = bookWithNotes();
    const note = buildKbNote(book)!;
    expect(note.text.startsWith('---')).toBe(true);
    expect(note.text).toContain(`bookId: "${book.id}"`);
    expect(note.text).toContain('type: excerpt');
  });

  it('一条划线一条想法都没有的书不生成笔记', () => {
    const book = makeBook('书/空.epub', 'epub');
    book.meta.title = '空书';
    expect(buildKbNote(book)).toBeNull();
  });

  it('只有想法没有划线的条目也算（框选写想法不落原文）', () => {
    const book = makeBook('书/想法.epub', 'epub');
    book.meta.title = '想法书';
    addHighlight(book, { text: '', cfiRange: 'r1', comment: '只有想法' });
    const note = buildKbNote(book);
    expect(note).not.toBeNull();
    expect(note!.text).toContain('只有想法');
  });

  it('书名里的非法文件名被收干净', () => {
    const book = makeBook('书/x.epub', 'epub');
    book.meta.title = 'a/b:c*d';
    addHighlight(book, { text: '一句', cfiRange: 'c1' });
    expect(kbNotePath(book)).toBe(`${KB_SYNC_DIR}/a b c d.md`);
  });
});
