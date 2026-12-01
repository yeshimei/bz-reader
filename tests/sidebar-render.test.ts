import { describe, expect, it } from 'vitest';
import type { ReaderBook } from '../src/data/schema';
import type { FoliateTOCItem } from '../src/types/foliate';
import { viewSidebar, type SidebarView } from '../src/shell/render/sidebar';

/**
 * 侧栏两处真机反馈：
 *   1. 划线列表点一条 → 直接回原文，不再弹「标注」卡（那一层还得再点一次
 *      「回到原文」，等于把一步拆成两步）；
 *   2. 目录行右边的百分比是「第几项 / 共几项」估出来的，不是真实进度，
 *      放在每一行反而让人以为翻页有误差。
 */
function book(): ReaderBook {
  return {
    id: 'b1',
    meta: { title: '红楼梦', author: '曹雪芹' },
    fileRef: { vaultPath: 'Books/a.epub', format: 'epub' },
    reading: { position: { percent: 0.1 }, stats: { totalReadTime: 0, lastReadTime: 0 }, sessions: [] },
    notes: {
      highlights: [
        {
          id: 'm1',
          text: '假作真时真亦假',
          cfiRange: 'epubcfi(/6/4!/2/2,/1:0,/1:6)',
          chapterTitle: '第一回',
          color: 'amber',
          createdAt: 1,
        },
      ],
      excerpts: [],
      bookmarks: [],
    },
    addedAt: 1,
    updatedAt: 1,
  };
}

const toc: FoliateTOCItem[] = [
  { label: '第一回', href: 'a#1' },
  { label: '第二回', href: 'a#2' },
];

function view(patch: Partial<SidebarView> = {}, b: ReaderBook = book()): string {
  return viewSidebar({
    book: b,
    tab: 'toc',
    toc,
    activeLabel: '第一回',
    activeHref: 'a#1',
    aiLog: [],
    aiReady: false,
    aiProvider: '未配置',
    ...patch,
  });
}

describe('划线列表', () => {
  it('点一条直接跳原文（data-act 是 hljump，不是 hlcard）', () => {
    const html = view({ tab: 'highlights' });
    expect(html).toContain('data-act="hljump"');
    expect(html).not.toContain('data-act="hlcard"');
  });

  /* 2026-11-20 真机反馈：侧栏划线页顶部那颗「加入复习」入口撤掉，
     复习改从文字工具栏 / 书右键进入。划线页只留「看 / 跳回去 / 删」。 */
  it('划线页顶部不再有「加入复习」入口', () => {
    const html = view({ tab: 'highlights' });
    expect(html).not.toContain('data-act="reviewadd"');
    expect(html).not.toContain('bzs-hlacts');
  });

  it('仍保留行内的删除按钮（带二次确认由 actions 负责）', () => {
    expect(view({ tab: 'highlights' })).toContain('data-act="delmark"');
  });

  /**
   * 分类排序两档（2026-11-26）。
   *
   * 群友反馈：同章里后划的排到了先划的前面，看着乱。设置里给了两档：
   * 默认按时间（等于升级前的行为），切「按原文」按书里谁在前。
   *
   * 构造刻意让两边相反：先划的那条在原文靠后，后划的那条在原文靠前。
   */
  function reversedBook(): ReaderBook {
    const b = book();
    b.notes.highlights = [
      {
        id: 'm-back',
        text: '原文靠后的那句',
        cfiRange: 'epubcfi(/6/4!/4/2/2,/1:400,/1:412)',
        chapterIndex: 0,
        chapterTitle: '第一回',
        color: 'amber',
        createdAt: 1_000,
      },
      {
        id: 'm-front',
        text: '原文靠前的那句',
        cfiRange: 'epubcfi(/6/4!/4/2/2,/1:0,/1:12)',
        chapterIndex: 0,
        chapterTitle: '第一回',
        color: 'amber',
        createdAt: 2_000,
      },
    ];
    return b;
  }

  it('默认按添加时间排，升级前后顺序不变', () => {
    const html = view({ tab: 'highlights' }, reversedBook());
    expect(html.indexOf('原文靠后的那句')).toBeLessThan(html.indexOf('原文靠前的那句'));
  });

  it('切到按原文后，同章内按书里位置排', () => {
    const html = view({ tab: 'highlights', markSort: 'text' }, reversedBook());
    expect(html.indexOf('原文靠前的那句')).toBeLessThan(html.indexOf('原文靠后的那句'));
  });

  it('两档都不改章节分组的先后', () => {
    const b = reversedBook();
    b.notes.highlights.push({
      id: 'm-ch2',
      text: '第二章的那句',
      cfiRange: 'epubcfi(/6/6!/4/2/2,/1:0,/1:12)',
      chapterIndex: 1,
      chapterTitle: '第二回',
      color: 'amber',
      createdAt: 500,
    });
    for (const markSort of ['time', 'text'] as const) {
      const html = view({ tab: 'highlights', markSort }, b);
      expect(html.indexOf('第一回')).toBeLessThan(html.indexOf('第二回'));
    }
  });
});

describe('页签 · 纯图标', () => {
  /* 定稿：页签不写字，四颗图标等分居中，名字靠视觉隐藏文本。
     文字+图标并排在 300px 的侧栏里要占掉一半宽度，图标反而变小。 */
  it('只画图标，不画文字标签', () => {
    const visible = view().replace(/<span class="bzs-sr-only">[\s\S]*?<\/span>/g, '');
    expect(visible).toContain('data-tab="toc"');
    expect(visible).not.toContain('>目录<');
    expect(visible).not.toContain('>书签<');
  });

  it('图标用 Obsidian 原生那套（bzs-ico-native）', () => {
    expect(view()).toContain('bzs-ico-native');
  });

  it('名字留在视觉隐藏文本上，不挂悬停气泡', () => {
    const html = view();
    expect(html).toContain('<span class="bzs-sr-only">目录</span>');
    expect(html).not.toContain('aria-label=');
  });
});

describe('AI 页签', () => {
  /* 入口平权：基础版也保留 AI 页签，点进去是高级版说明/解锁，
     而不是让页签整个消失。 */
  it('页签始终包含 AI，不按版本过滤', () => {
    const html = view();
    expect(html).toContain('data-tab="ai"');
  });
});

describe('目录行', () => {
  it('不再画百分比', () => {
    const html = view();
    expect(html).not.toContain('class="pc"');
    expect(html).not.toContain('%');
  });

  it('当前章仍然只有一行高亮', () => {
    const html = view();
    expect(html.match(/bzs-chaprow on/g)?.length).toBe(1);
  });

  /* 2026-11-30 作者定：目录画书给的原文，不再剥「第1章」「一、」「3.」
     「Chapter 1」这类编号——正文里明明有章号，目录里没有，两边对不上。 */
  it.each(['第1章  爆裂党', '一、起', '3. 归途', 'Chapter 1 Whispers'])(
    '目录行原样显示 %s',
    (label) => {
      const html = view({ toc: [{ label, href: 'a#1' }] });
      /* 断可见文本那一格：data-label / 读屏文本一直就是原始 label，
         拿整段 HTML 去 toContain 会永远通过，测不到剥没剥。 */
      expect(html).toContain(`<span class="t">${label}</span>`);
    },
  );
});

describe('目录折叠', () => {
  const tree: FoliateTOCItem[] = [
    {
      label: '第一卷',
      href: 'a#1',
      subitems: [
        { label: '第一章 甄士隐梦幻识通灵', href: 'a#1-1' },
        { label: '第二章 贾夫人仙逝扬州城', href: 'a#1-2' },
      ],
    },
    { label: '第二卷', href: 'a#2' },
  ];

  it('有子目录的行带折叠按钮', () => {
    expect(view({ toc: tree })).toContain('data-act="toctoggle"');
  });

  it('没有子目录的行不显示折叠按钮（不留空位）', () => {
    expect(view({ toc: [{ label: '单章', href: 'a#9' }] })).not.toContain('data-act="toctoggle"');
  });

  /* 真机反馈：整本书的目录是一层平铺（没有任何可折叠项）时，每行左边还空着
     一枚隐藏的箭头位，标题整体往右缩，跟上面「共 N 节」的左边对不上。
     没有可折叠项就不画占位；目录真有两级时仍画——同级标题左边缘靠它对齐。 */
  it('目录没有任何子项时不画折叠占位（标题与「共 N 节」左对齐）', () => {
    expect(view({ toc })).not.toContain('class="tw');
  });

  it('目录里有子项时，无子项的行仍留同宽占位（同级标题左对齐）', () => {
    expect(view({ toc: tree })).toContain('class="tw is-empty"');
  });

  it('默认展开：子章节都渲染出来', () => {
    const html = view({ toc: tree });
    expect(html).toContain('第一章 甄士隐梦幻识通灵');
    expect(html).toContain('第二章 贾夫人仙逝扬州城');
  });

  it('折叠后只藏子项，父项还在（还能点回去）', () => {
    const html = view({ toc: tree, collapsed: new Set(['a#1']) });
    expect(html).not.toContain('第一章 甄士隐梦幻识通灵');
    expect(html).toContain('第一卷');
  });

  it('折叠状态跟着 href 走，不误伤同名章节', () => {
    const html = view({ toc: tree, collapsed: new Set(['a#2']) });
    expect(html).toContain('第一章 甄士隐梦幻识通灵');
  });
});

describe('页签计数', () => {
  /* 真机反馈（2026-11-09）：目录页签右上角的数字没有意义——它是「这本书
     有多少节」，跟「我要去哪一章」无关，还和图标抢地方。去掉之后只留书签
     与划线两个数：那两个是「我在这本书里留过多少东西」，值得看。
     样式改成实心铜点（见 sidebar.css），超过 99 收成 99+。 */

  function tabBtn(html: string, tab: string): string {
    const at = html.indexOf(`data-tab="${tab}"`);
    expect(at).toBeGreaterThan(-1);
    const start = html.lastIndexOf('<button', at);
    return html.slice(start, html.indexOf('</button>', at));
  }

  function withHighlights(n: number): ReaderBook {
    const b = book();
    b.notes.highlights = Array.from({ length: n }, (_, i) => ({
      id: `m${i}`,
      text: `划线 ${i}`,
      cfiRange: 'epubcfi(/6/4!/2/2,/1:0,/1:6)',
      chapterTitle: '第一回',
      color: 'amber',
      createdAt: i,
    }));
    return b;
  }

  it('目录页签不画数字', () => {
    expect(tabBtn(view({ tab: 'toc' }), 'toc')).not.toContain('class="n"');
  });

  it('书签与划线照常显示条数', () => {
    const html = view({ tab: 'highlights' }, withHighlights(3));
    expect(tabBtn(html, 'highlights')).toContain('<span class="n">3</span>');
  });

  it('超过 99 收成 99+，不然三位数会把页签挤歪', () => {
    const html = view({ tab: 'highlights' }, withHighlights(137));
    expect(tabBtn(html, 'highlights')).toContain('<span class="n">99+</span>');
    expect(tabBtn(html, 'highlights')).not.toContain('137');
  });
});

describe('书签列表', () => {
  function withBookmark(percent = 0.42): ReaderBook {
    const b = book();
    b.notes.bookmarks.push({
      id: 'k1',
      cfi: 'epubcfi(/6/4!/2/2,/1:0,/1:6)',
      percent,
      chapterTitle: '第一回',
      label: '葬花',
      createdAt: 1,
    });
    return b;
  }

  it('书签的百分比保留（书签是「读到这里」的坐标，有用）', () => {
    const html = view({ tab: 'bookmarks' }, withBookmark());
    expect(html).toContain('42%');
  });

  /* 真机反馈：书名、百分比、目录名挤在同一行，300px 的侧栏里三个都被截。
     目录名挪到第二行，第一行只留「书签名 + 百分比 + 删除」。 */
  it('目录名单独一行：第一行闭合的 .hd 之后才是 em', () => {
    const html = view({ tab: 'bookmarks' }, withBookmark());
    const row = html.slice(html.indexOf('class="bzs-mkrow"'));
    expect(row).toMatch(/class="hd"[\s\S]*?<\/div>\s*<em>/);
  });

  it('目录名不在第一行里', () => {
    const html = view({ tab: 'bookmarks' }, withBookmark());
    const row = html.slice(html.indexOf('class="bzs-mkrow"'));
    const head = row.slice(0, row.indexOf('</div>'));
    expect(head).not.toContain('第一回');
    expect(head).toContain('葬花');
  });
});

describe('目录计数与剪藏本状态', () => {
  const grouped: FoliateTOCItem[] = [
    {
      label: '少数派',
      href: 'a#0',
      count: 2,
      subitems: [
        { label: '城市漫步指南', href: 'a#1', state: 'read' },
        { label: '派早报：Apple 公布 Swift Student Challenge 安排、微软发布 Auto SR 等', href: 'a#2', state: 'unread' },
      ],
    },
  ];

  it('「共 N 节」只数文章，不把源分组算进去', () => {
    const html = view({ toc: grouped });
    expect(html).toContain('共 2 节');
    expect(html).not.toContain('共 3 节');
  });

  it('源分组行显示篇数', () => {
    const html = view({ toc: grouped });
    const groupRow = html.slice(html.indexOf('data-href="a#0"'));
    expect(groupRow).toContain('<span class="n">2</span>');
  });

  /* 可见文本就是完整标题：读屏读这一份（不再另挂一份 sr-only 标题，
     否则同一行念两遍）。 */
  it('目录行带完整标题（读屏可读全）与阅读状态', () => {
    const html = view({ toc: grouped });
    expect(html).toContain('<span class="t">派早报：Apple 公布 Swift Student Challenge 安排、微软发布 Auto SR 等</span>');
    expect(html).toContain('data-state="read"');
    expect(html).toContain('data-state="unread"');
  });
});

/**
 * 划线列表底部的「查看名词 / 查看段落」（2026-11-30）。
 *
 * 存过的划线有两处入口：文字工具条上那颗按钮，和侧栏这一条的最下面。
 * 行首仍然只有笔色那一颗圆点——作者 2026-12-01 定稿：两枚点并排太挤，
 * 「已存」由底部的按钮表达就够了。
 */
describe('划线列表 · 查看按钮与单颗笔色点', () => {
  function withKb(kind: 'term' | 'passage', path = '文献/心流.md'): ReaderBook {
    const b = book();
    b.notes.highlights[0].kb = [{ kind, path, at: 1 }];
    return b;
  }

  it('存过名词：最下面一颗「查看名词」，带 kbopen', () => {
    const html = view({ tab: 'highlights' }, withKb('term'));
    expect(html).toContain('data-act="kbopen"');
    expect(html).toContain('data-path="文献/心流.md"');
    expect(html).toContain('>查看名词</button>');
    expect(html).not.toContain('查看名词 ·');
  });

  it('存过段落：写「查看段落」，不带笔记名', () => {
    const html = view({ tab: 'highlights' }, withKb('passage', '文献/注意力.md'));
    expect(html).toContain('>查看段落</button>');
    expect(html).not.toContain('查看段落 ·');
  });

  it('按钮排在想法下面：这一条先原文、再想法、最后查看', () => {
    const b = withKb('term');
    b.notes.highlights[0].comment = '我的想法';
    const html = view({ tab: 'highlights' }, b);
    expect(html.indexOf('我的想法')).toBeLessThan(html.indexOf('查看名词'));
  });

  it('行首只有笔色那一颗圆点（不叠第二颗）', () => {
    const html = view({ tab: 'highlights' }, withKb('term'));
    const at = html.indexOf('<span class="tx">');
    const tx = html.slice(at, html.indexOf('</span>', at));
    expect(tx.match(/<i class="dot"/g)).toHaveLength(1);
  });

  it('没存过：不出现查看按钮', () => {
    const html = view({ tab: 'highlights' });
    expect(html).not.toContain('kbopen');
  });
});
