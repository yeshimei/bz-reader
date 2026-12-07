import { describe, expect, it } from 'vitest';
import type { MarkRow } from '../src/shell/domain';
import { noteCardHtml, viewNotes } from '../src/shell/render/notes';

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
    ...patch,
  };
}

function html(patch: Partial<Parameters<typeof viewNotes>[0]> = {}): string {
  return viewNotes({
    marks: [mark('a'), mark('b')],
    filter: 'all',
    kw: '',
    tag: '',
    tags: [],
    tagOpen: false,
    range: { kind: 'all' },
    rangeBooks: [],
    rangeTotal: 0,
    rangePick: false,
    reviewIdx: 0,
    select: false,
    picked: [],
    ...patch,
  });
}

describe('标注多选（笔记页）', () => {
  it('非选择模式：有「选择」入口，没有逐条 checkbox', () => {
    const h = html();
    expect(h).toContain('data-act="notesel"');
    expect(h).not.toContain('data-act="notepick"');
  });

  /* 2026-11-08：笔记头换成圆形语汇，「选择」是动作而不是筛选值，
     所以做成圆形图标钮（勾选列表），名字交给视觉隐藏文本（不挂 aria-label/title）。 */
  it('「选择」是圆形图标钮，不再是一颗文字按钮', () => {
    const h = html();
    const btn = h.match(/<button[^>]*data-act="notesel"[^>]*>[\s\S]*?<\/button>/)?.[0] ?? '';
    expect(btn).toContain('bzs-round');
    expect(btn).toContain('<span class="bzs-sr-only">选择</span>');
    expect(btn.replace(/<span class="bzs-sr-only">[\s\S]*?<\/span>/g, '')).not.toContain('选择');
  });

  /* 图标名写错时 ico() 会吐一个空 <svg>，按钮就变成一颗空圆——
     在真机上很难看出是 bug 还是设计。 */
  it('「选择」钮里真的画了图标', () => {
    const h = html();
    const at = h.indexOf('data-act="notesel"');
    const around = h.slice(at, at + 400);
    expect(around).toContain('<svg');
    expect(around).toContain('<path');
  });

  it('选择模式：每条卡片可勾选，顶部显示已选数量与批量操作', () => {
    const h = html({ select: true, picked: ['a'] });
    expect(h).toContain('data-act="notepick"');
    expect(h).toContain('已选 1 条');
    expect(h).toContain('data-act="notedrop"');
    expect(h).toContain('data-act="noteall"');
  });

  it('勾选框带 data-id，能对上具体那一条', () => {
    const h = html({ select: true, picked: [] });
    expect(h).toContain('data-act="notepick" data-id="a"');
    expect(h).toContain('data-act="notepick" data-id="b"');
  });

  it('已选中的卡片带 on 标记（重绘后仍看得出选没选）', () => {
    const h = html({ select: true, picked: ['a'] });
    expect(h).toMatch(/data-id="a"[^>]*class="[^"]*on|class="[^"]*on[^"]*"[^>]*data-id="a"/);
  });

  it('选择模式下不再出现「回到原文 / 双向链接」，避免误触走错', () => {
    const h = html({ select: true, picked: [] });
    expect(h).not.toContain('data-act="jumpmark"');
    expect(h).not.toContain('data-act="copylink"');
  });
});

describe('笔记页 · 想法标签与书名范围（2026-12-07）', () => {
  it('没有标签时不冒出标签入口', () => {
    expect(html()).not.toContain('data-act="notetagmenu"');
  });

  it('有标签时出「# 标签 · N」按钮，展开后是一枚枚可点的标签', () => {
    const h = html({
      tags: [
        { tag: '对话', count: 3 },
        { tag: '对话/父亲视角', count: 2 },
      ],
      tagOpen: true,
    });
    expect(h).toContain('data-act="notetagmenu"');
    expect(h).toContain('data-act="notetag" data-v="对话"');
    expect(h).toContain('data-act="notetag" data-v="对话/父亲视角"');
    /* 父标签带子级的总数要显示出来，和筛选结果对得上 */
    expect(h).toContain('<i>3</i>');
  });

  it('卡片上显示这条想法的标签，点一下就能筛', () => {
    const h = noteCardHtml(mark('a', { tags: ['对话/父亲视角'] }));
    expect(h).toContain('data-act="notetag" data-v="对话/父亲视角"');
    expect(h).toContain('#对话/父亲视角');
  });

  it('范围按钮显示当前范围；展开时列书并可勾', () => {
    const h = html({
      range: { kind: 'all' },
      rangeTotal: 3,
      rangePick: true,
      rangeBooks: [{ id: 'b1', title: '围城' }],
    });
    expect(h).toContain('data-act="noterange"');
    expect(h).toContain('全部 3 本');
    expect(h).toContain('data-act="noterangepick" data-id="b1"');
  });

  it('选了某本书时按钮写「指定 1 本」', () => {
    const h = html({ range: { kind: 'books', ids: ['b1'] }, rangeTotal: 3 });
    expect(h).toContain('指定 1 本');
  });
});

/**
 * 知识盒双链：存在划线自己身上，显示成一枚可点的标签。
 *
 * 以前它是想法里的一行 `[[…]]` 纯文本——看得见文字、点不动，而且用户一改想法
 * 就把它删了。现在想法归想法，链接归链接，点标签直接开知识盒那篇笔记。
 */
describe('标注卡 · 知识盒标签', () => {
  it('没有链接：不冒出空标签', () => {
    expect(noteCardHtml(mark('a'))).not.toContain('data-act="kbopen"');
  });

  it('存过名词：卡片上有「名词」标签，带笔记路径与显示名', () => {
    const h = noteCardHtml(mark('a', { kb: [{ kind: 'term', path: '文献/心流.md', at: 1 }] }));
    expect(h).toContain('data-act="kbopen"');
    expect(h).toContain('data-path="文献/心流.md"');
    expect(h).toContain('心流');
  });

  it('名词与段落各一格，两颗都在', () => {
    const h = noteCardHtml(
      mark('a', {
        kb: [
          { kind: 'term', path: '文献/心流.md', at: 1 },
          { kind: 'passage', path: '文献/注意力.md', at: 2 },
        ],
      }),
    );
    expect(h.match(/data-act="kbopen"/g)?.length).toBe(2);
  });
});
