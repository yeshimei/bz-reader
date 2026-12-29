import { describe, expect, it } from 'vitest';
import type { MarkRow } from '../src/shell/domain';
import { noteCardHtml, viewNotes, fitTagPop } from '../src/shell/render/notes';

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

  it('标注卡动作行有「复制原文」按钮，带着划线 id 与书 id', () => {
    const h = noteCardHtml(mark('a'));
    expect(h).toContain('data-act="copymarktext" data-id="a" data-book="b1"');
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
    const h = noteCardHtml(
      mark('a', { comment: '想到 #对话/父亲视角 这一层', tags: ['对话/父亲视角'] }),
    );
    expect(h).toContain('data-act="notetag" data-v="对话/父亲视角"');
    expect(h).toContain('#对话/父亲视角');
  });

  it('标签长在想法正文里，不再另起一排胶囊', () => {
    const h = noteCardHtml(
      mark('a', { comment: '父亲在饭桌上 #对话/父亲视角 说话', tags: ['对话/父亲视角'] }),
    );
    const cm = h.match(/<div class="cm">[\s\S]*?<\/div>/)?.[0] ?? '';
    expect(cm).toContain('class="bzs-itag"');
    expect(cm).toContain('父亲在饭桌上');
    expect(h).not.toContain('bzs-ntags');
  });

  it('标签下拉是一列，不再是横排标签云', () => {
    const h = html({
      tags: [{ tag: '对话', count: 3 }],
      tagOpen: true,
    });
    expect(h).toContain('class="bzs-tagpop"');
    expect(h).toContain('class="bzs-tagpop-row');
    expect(h).not.toContain('bzs-ntagpanel');
  });

  /**
   * 下拉夹进视口（2026-12-09 真机）：手机上标签按钮落在行尾，288px 宽
   * 的下拉按按钮左边对齐就顶出屏幕右边，末几行文字被裁。挂载时量一次、
   * 往左挪到贴住视口左缘为止。
   */
  describe('标签下拉夹进视口', () => {
    const rect = (left: number, width: number) => ({ left, top: 0, width, height: 0 });

    function fakeRoot(pickLeft: number, popWidth: number, viewWidth: number): HTMLElement {
      /* 桩要跟真 DOM 同形：`fitTagPop` 复位用 `style.removeProperty('left')`
         （静态内联赋值会被社区目录 lint 判错），假 style 也得有这个函数。 */
      const pop = {
        style: {
          left: '',
          removeProperty: (name: string) => {
            if (name === 'left') pop.style.left = '';
            return '';
          },
        } as unknown as CSSStyleDeclaration,
        getBoundingClientRect: () => rect(pickLeft, popWidth),
        parentElement: { getBoundingClientRect: () => rect(pickLeft, 84) },
      };
      const g = globalThis as unknown as Record<string, unknown>;
      g.window = { ...(g.window as object), innerWidth: viewWidth };
      return { querySelector: () => pop } as unknown as HTMLElement;
    }

    it('右侧放得下：不动', () => {
      const root = fakeRoot(100, 288, 1000);
      fitTagPop(root);
      const pop = root.querySelector('.bzs-tagpop') as unknown as { style: { left: string } };
      expect(pop.style.left).toBe('');
    });

    it('右侧放不下：往左挪，右缘贴住视口', () => {
      const root = fakeRoot(900, 288, 1024);
      fitTagPop(root);
      const pop = root.querySelector('.bzs-tagpop') as unknown as { style: { left: string } };
      /* 900 + 288 = 1188，超出 1024-8=1016 → 往左 172 */
      expect(pop.style.left).toBe('-172px');
    });

    it('按钮本身就贴左缘：最多挪到左缘，不反向溢出', () => {
      const root = fakeRoot(6, 288, 200);
      fitTagPop(root);
      const pop = root.querySelector('.bzs-tagpop') as unknown as { style: { left: string } };
      /* 挪到 0 就是极限：宁可右边仍被裁，也不让下拉从左边逃出屏幕 */
      expect(pop.style.left).toBe('');
    });

    it('没有下拉时静默返回', () => {
      const root = { querySelector: () => null } as unknown as HTMLElement;
      expect(() => fitTagPop(root)).not.toThrow();
    });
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
