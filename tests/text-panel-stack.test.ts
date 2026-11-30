import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { overlayHtml } from '../src/shell/overlay';
import { RT } from '../src/shell/runtime';
import { DEFAULT_SHELL_STATE, setState } from '../src/shell/state';
import { setShellSource, type ShellSource } from '../src/shell/source';
import { DEFAULT_SETTINGS } from '../src/data/settings';
import { addHighlight } from '../src/data/notes';
import { makeApp, makeStore, testBook } from './helpers/plugin-harness';

/**
 * 工具条合并后的浮层形状（S11 定稿）。
 *
 * 定下来的几件事，每一条在这里都有一个断言：
 *   1. 桌面点划线：想法气泡在**上**、工具条在**下**，整块再贴到划线上面；
 *   2. 桌面想法 / 书摘 / AI：正文在上、同一枚工具条在下，工具条不因换面板而换位置；
 *   3. 手机：面板独立成遮罩弹窗（不跟工具条走）；例外是 AI 的二级菜单——
 *      它要贴着刚点的工具条，手机上也叠成「工具条 + 菜单」一列（2026-11-30）；
 *   4. 手机删除确认与书摘 / AI 同一张遮罩弹窗，桌面维持原来的浮卡。
 *
 * 只断言「有没有这一块、谁在谁前面」，不断言具体 class 拼写之外的东西。
 */

/* 手机 / 桌面在这里切：overlay 只按 isMobileEnv 分叉，不认 force-mobile 验收开关 */
const { flags } = vi.hoisted(() => ({ flags: { mobile: false } }));

vi.mock('../src/core/mobile', () => ({
  isMobileEnv: () => flags.mobile,
  isMobileShell: () => flags.mobile,
  LIBRARY_WIDE: 1000,
  isCompactLibrary: () => false,
}));

/* 这几层全在授权后面；形状测试只关心长得对不对，不关心卖什么 */
vi.mock('../src/data/entitlement', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/entitlement')>();
  return { ...actual, can: () => true };
});

afterEach(() => {
  flags.mobile = false;
  RT.sel = null;
  setShellSource(null);
  setState({ ...DEFAULT_SHELL_STATE });
});

function install(books: unknown[], withBz = false): void {
  const app = makeApp();
  /* 知识盒两颗只在 bz 门面就绪时出现。这组测试里要验它们的文案，
     所以按需给一份最小门面；不传的用例保持「没装 bz」。 */
  if (withBz) {
    (app as unknown as Record<string, unknown>).plugins = {
      plugins: {
        bz: {
          manifest: { version: '9.9.9' },
          knowledge: { openTermNote: () => undefined, openPassageNote: () => undefined },
        },
      },
      manifests: { bz: { version: '9.9.9' } },
    };
  }
  setShellSource({
    app,
    repo: {
      all: () => books,
      byId: (id: string) => (books as Array<{ id: string }>).find((b) => b.id === id),
    },
    store: makeStore(),
    settings: () => ({ ...DEFAULT_SETTINGS, exportDir: '书摘' }),
    searchText: async () => [],
    hasOpenReader: () => true,
    setGoal: () => undefined,
  } as unknown as ShellSource);
}

/** 一本书 + 一条划线；`comment` 有值时这条划线带着想法 */
function marked(comment?: string, cfiRange = 'cfi1'): { book: ReturnType<typeof testBook>; markId: string } {
  const book = testBook('b1', '测试书');
  const mark = addHighlight(book as never, {
    text: '划线原文一段',
    cfiRange,
    chapterTitle: '第一章',
    color: 'green',
    comment,
  });
  return { book, markId: mark.id };
}

/** 打开某个浮层并取它渲染出来的 HTML；`anchor` 是「从工具条点出来」的标志 */
function render(
  kind: 'hltools' | 'idea' | 'quote' | 'ai' | 'confirmdel',
  markId = '',
  anchor?: { left: number; top: number; width?: number; height?: number },
): string {
  setState({
    ...DEFAULT_SHELL_STATE,
    bookId: 'b1',
    overlay:
      kind === 'quote'
        ? { kind, text: '划线原文一段', bookId: 'b1', chapterTitle: '第一章', markId, ...(anchor ? { anchor } : {}) }
        : kind === 'ai'
          ? { kind, text: '划线原文一段', bookId: 'b1', markId, ...(anchor ? { anchor } : {}) }
          : { kind, markId, bookId: 'b1', ...(anchor ? { anchor } : {}) },
  });
  return overlayHtml();
}

describe('桌面：想法气泡与工具条叠成一列', () => {
  it('点划线：气泡在上、工具条在下', () => {
    const { book, markId } = marked('这条想法');
    install([book]);
    const html = render('hltools', markId);

    expect(html).toContain('bzs-tb-stack');
    expect(html).toContain('bzs-mark-bubble');
    expect(html.indexOf('bzs-mark-bubble')).toBeLessThan(html.indexOf('class="bzs-tb"'));
  });

  it('六颗动作全走 hl*，且带上这条划线的 id', () => {
    const { book, markId } = marked('这条想法');
    install([book]);
    const html = render('hltools', markId);

    for (const act of ['hlcolor', 'hlidea', 'hlquote', 'hlai', 'copylink', 'hlcopy', 'hldel']) {
      expect(html).toContain(`data-act="${act}"`);
    }
    expect(html).toContain(`data-id="${markId}"`);
    /* 划词那套动作名不该漏进点划线的浮层：两套同名按钮会各发各的动作 */
    expect(html).not.toContain('selidea');
  });

  it('划线上没有想法时，不出现空气泡', () => {
    const { book, markId } = marked();
    install([book]);
    expect(render('hltools', markId)).not.toContain('bzs-mark-bubble');
  });

  it('桌面上没有「⋯」：五颗（+删除）全平铺', () => {
    const { book, markId } = marked();
    install([book]);
    expect(render('hltools', markId)).not.toContain('data-act="more"');
  });

  /* 桌面默认顺序是「气泡在上、工具条在下」；整块翻到划线下方时由
     placeAnchored 加 is-down 反转。stack 本身不能带手机标记，
     否则「落在下方」会被手机规则接管。 */
  it('桌面的 stack 不带手机标记，默认顺序由 HTML 决定', () => {
    const { book, markId } = marked('这条想法');
    install([book]);
    const html = render('hltools', markId);

    expect(html).toContain('class="bzs-tb-stack"');
    expect(html).not.toContain('bzs-tb-stack is-mobile');
  });
});

describe('桌面：想法 / 书摘 / AI 的正文在上、工具条在下', () => {
  it('想法输入框在工具条上面，且「想法」是亮着的', () => {
    const { book, markId } = marked();
    install([book]);
    const html = render('idea', markId);

    expect(html).toContain('bzs-tb-stack');
    expect(html.indexOf('bzs-sheet-input')).toBeLessThan(html.indexOf('class="bzs-tb"'));
    expect(html).toContain('class="bzs-sbtn pri on" data-act="hlidea"');
  });

  it('书摘卡下面也是同一枚工具条，亮「书摘」', () => {
    const { book, markId } = marked();
    install([book]);
    const html = render('quote', markId);

    expect(html).toContain('bzs-tb-stack');
    expect(html.indexOf('bzs-qcard')).toBeLessThan(html.indexOf('class="bzs-tb"'));
    expect(html).toContain('class="bzs-sbtn on" data-act="hlquote"');
  });

  it('从刚划的选区开书摘（还没有划线）：走 sel*，且不出现删除', () => {
    const { book } = marked();
    install([book]);
    const html = render('quote');

    expect(html).toContain('class="bzs-sbtn on" data-act="selquote"');
    expect(html).not.toContain('data-act="hldel"');
  });

  it('AI 卡下面同理，亮「AI」', () => {
    const { book, markId } = marked();
    install([book]);
    const html = render('ai', markId);

    expect(html).toContain('bzs-tb-stack');
    expect(html).toContain('class="bzs-sbtn on" data-act="hlai"');
  });
});

/**
 * AI 菜单 / 追问浮框的翻边（2026-11-16）：整块落到划线下方时，
 * 工具条要贴字、AI 面板从它下面展开——和想法气泡同一套，不要反过来
 * 「面板贴字、工具条压在面板下面」。
 *
 * 落点由 placeAnchored 判，翻转由 is-down 这一个类交给样式。
 */
describe('AI 落到下方：工具条在上、面板在下', () => {
  it('默认（落在上方）：面板在前、工具条在后', () => {
    const { book, markId } = marked();
    install([book]);
    const html = render('ai', markId);

    expect(html.indexOf('bzs-ai-panel-body')).toBeLessThan(html.indexOf('class="bzs-tb"'));
  });

  it('菜单态同理：五项菜单在前、工具条在后', () => {
    const { book, markId } = marked();
    install([book]);
    setState({
      ...DEFAULT_SHELL_STATE,
      bookId: 'b1',
      overlay: { kind: 'ai', menu: true, text: '划线原文一段', bookId: 'b1', markId },
    });
    const html = overlayHtml();

    expect(html.indexOf('bzs-aimenu')).toBeLessThan(html.indexOf('class="bzs-tb"'));
  });

  /* 翻转只发生在真实布局里（node 测不到行高与翻边结果），这里锁的是
     「哪一端认哪个类」这条契约——CSS 是它唯一的落点，master 上这条测试
     已经按同样方式写过，所以沿用 readFileSync 而不是硬造 DOM。 */
  it('样式：桌面落在下方反转，手机落在上方反转', () => {
    const css = readFileSync(new URL('../src/shell/styles/overlay.css', import.meta.url), 'utf8');
    const flat = css.replace(/\s+/g, ' ');
    const at = flat.indexOf('.bzs-ai-panel .bzs-tb-stack.is-down');
    expect(at).toBeGreaterThan(-1);
    expect(flat.slice(at, at + 160)).toContain('column-reverse');
    /* 桌面默认「菜单在上、工具条在下」：落到下方时反转。
       手机默认「工具条在上、菜单在下」：落到上方时才反转。
       两条必须分开写，否则手机落在下方会跟着桌面规则一起翻。 */
    expect(flat).toContain('.bzs-ai-menu .bzs-tb-stack:not(.is-mobile).is-down');
    expect(flat).toContain('.bzs-ai-menu .bzs-tb-stack.is-mobile.is-up');
  });
});

/**
 * 手机上的 AI 菜单（2026-11-30）：以前走遮罩弹窗、落在屏幕正中，离刚点的
 * 工具条很远。现在和桌面一样贴条——工具条在上、五项菜单从它下面展开，
 * 下方放不下就翻到上方（顺序交给 is-up 反转）。
 *
 * 只改菜单；选了某一项之后的 AI 对话卡仍是居中的整屏弹窗。
 */
describe('手机：AI 菜单贴工具条，不居中', () => {
  function menuHtml(): string {
    flags.mobile = true;
    const { book, markId } = marked();
    install([book]);
    setState({
      ...DEFAULT_SHELL_STATE,
      bookId: 'b1',
      overlay: { kind: 'ai', menu: true, text: '划线原文一段', bookId: 'b1', markId },
    });
    return overlayHtml();
  }

  it('不压遮罩、不是居中弹窗', () => {
    const html = menuHtml();
    expect(html).not.toContain('bzs-scrim');
    expect(html).not.toContain('is-dialog');
  });

  it('工具条与菜单叠成一列：工具条在前（贴着划线），菜单在后', () => {
    const html = menuHtml();
    expect(html).toContain('bzs-aimenu');
    expect(html).toContain('class="bzs-tb"');
    expect(html.indexOf('class="bzs-tb"')).toBeLessThan(html.indexOf('bzs-aimenu'));
    /* 手机默认顺序靠这个标记区分：翻到划线上方时才反转 */
    expect(html).toContain('class="bzs-tb-stack is-mobile"');
  });

  it('五项菜单一项不少，仍是同一份数据', () => {
    const html = menuHtml();
    for (const task of ['explain', 'translate', 'summarize', 'follow', 'book']) {
      expect(html, task).toContain(`data-task="${task}"`);
    }
  });

  it('手机上的工具条用手机布局（三颗主路径 + ⋯）', () => {
    const html = menuHtml();
    expect(html).toContain('data-act="more"');
  });

  /* 从划词进来没有 markId：这段字可能已经存过名词。判据要和 showSelbar /
     knowledgeEntry 一样按 CFI 找，不能只看 markId——否则按钮写「存为名词」，
     点下去却走「已存在就打开」的分支。 */
  it('从划词打开菜单、这段已按 CFI 存过：工具条写「查看名词」', () => {
    flags.mobile = true;
    const { book } = marked();
    book.notes.highlights[0].kb = [{ kind: 'term', path: '文献/心流.md', at: 1 }];
    install([book], true);
    RT.sel = {
      anchor: { left: 0, top: 0, width: 10, height: 10 },
      text: '划线原文一段',
      bookId: 'b1',
      chapterTitle: '第一章',
      cfiRange: 'cfi1',
    };
    setState({
      ...DEFAULT_SHELL_STATE,
      bookId: 'b1',
      overlay: { kind: 'ai', menu: true, text: '划线原文一段', bookId: 'b1' },
    });
    const html = overlayHtml();
    expect(html).toContain('查看名词');
    expect(html).not.toContain('存为名词');
  });
});

/**
 * 扫描版框选（2026-11-15 真机）：框选写想法时，想法卡下面那排又露全了。
 *
 * 定稿：未保存的框选 / 想法框只留「识别 · 想法 · 双链」，已保存的多一颗
 * 删除；书摘 / AI / 存为名词 / 存为段落 / 复制都要原文，一颗都不出现。
 * 判断只认定位串里的 `/r=`，普通划线的面板一个字不动。
 */
describe('框选矩形：想法框里的工具条也收窄', () => {
  const region = 'pdf/3/r=0.1,0.2,0.3,0.4';

  it('框选写想法：识别 / 想法 / 双链 / 删除，没有书摘 / AI / 名词 / 段落 / 复制', () => {
    const { book, markId } = marked('', region);
    install([book]);
    const html = render('idea', markId);

    for (const act of ['hlocr', 'hlidea', 'copylink', 'hldel']) expect(html, act).toContain(`data-act="${act}"`);
    for (const act of ['hlquote', 'hlai', 'hlterm', 'hlpassage', 'hlcopy']) {
      expect(html, act).not.toContain(`data-act="${act}"`);
    }
  });

  it('框选打开删除确认：同样只剩那四颗，后面不会再冒书摘 / AI', () => {
    const { book, markId } = marked('这条想法', region);
    install([book]);
    const html = render('confirmdel', markId, { left: 100, top: 300, width: 120, height: 20 });

    expect(html).toContain('data-act="hldel"');
    for (const act of ['hlquote', 'hlai', 'hlterm', 'hlpassage', 'hlcopy']) {
      expect(html, act).not.toContain(`data-act="${act}"`);
    }
  });

  it('普通划线不受影响：想法框里书摘 / AI / 复制照旧出现', () => {
    const { book, markId } = marked('');
    install([book]);
    const html = render('idea', markId);

    for (const act of ['hlquote', 'hlai', 'hlcopy']) expect(html, act).toContain(`data-act="${act}"`);
  });
});

describe('手机：面板独立成遮罩弹窗，不跟工具条', () => {
  it('想法：遮罩 + 独立弹窗，且没有工具条也没有气泡', () => {
    flags.mobile = true;
    const { book, markId } = marked('这条想法');
    install([book]);
    const html = render('idea', markId);

    expect(html).toContain('bzs-scrim');
    expect(html).toContain('bzs-text-scrim');
    expect(html).toContain('is-dialog');
    expect(html).not.toContain('class="bzs-tb"');
    expect(html).not.toContain('bzs-mark-bubble');
  });

  it('书摘：同样是一张独立弹窗', () => {
    flags.mobile = true;
    const { book } = marked();
    install([book]);
    const html = render('quote');

    expect(html).toContain('bzs-text-scrim');
    expect(html).not.toContain('class="bzs-tb"');
  });

  it('AI：同样是一张独立弹窗', () => {
    flags.mobile = true;
    const { book, markId } = marked();
    install([book]);
    const html = render('ai', markId);

    expect(html).toContain('bzs-text-scrim');
    expect(html).not.toContain('class="bzs-tb"');
  });

  it('点划线：工具条在上、想法气泡在下，整块贴字，其余动作收进「⋯」', () => {
    flags.mobile = true;
    const { book, markId } = marked('这条想法');
    install([book]);
    const html = render('hltools', markId);

    expect(html).toContain('bzs-tb-stack');
    expect(html).toContain('class="bzs-tb"');
    expect(html).toContain('data-act="more"');
    expect(html).toContain('bzs-tb-more');
    /* 手机上也要看得见想法，但顺序和桌面相反：工具条贴选区，
       气泡从它下面展开——气泡压的是划线以下的正文，不压划线本身 */
    expect(html).toContain('bzs-mark-bubble');
    expect(html.indexOf('class="bzs-tb"')).toBeLessThan(html.indexOf('bzs-mark-bubble'));
    expect(html).not.toContain('bzs-scrim');
    /* 手机默认顺序靠这个标记区分：翻到划线上方时才会被反转 */
    expect(html).toContain('class="bzs-tb-stack is-mobile"');
  });

  it('点划线但没有想法：手机也不摆空气泡', () => {
    flags.mobile = true;
    const { book, markId } = marked();
    install([book]);
    expect(render('hltools', markId)).not.toContain('bzs-mark-bubble');
  });

  it('删除确认也用同一张遮罩弹窗', () => {
    flags.mobile = true;
    const { book, markId } = marked();
    install([book]);
    expect(render('confirmdel', markId)).toContain('bzs-text-scrim');
  });
});

/**
 * 桌面端从文字工具框点「删除」：确认改成一条，和想法 / 书摘同一列。
 *
 * 以前这里是一张带标题的遮罩大卡（`bzs-modal`），压在正文上、还带一层
 * 半透明背景；用户点完删除得先关掉它才能继续读。现在是一条贴着工具条
 * 上方的确认条：位置跟工具条一致，不遮正文。
 */
describe('桌面：删除确认改成贴字的一条', () => {
  const anchor = { left: 100, top: 300, width: 120, height: 20 };

  it('从工具条点删除：确认条在上、工具条在下，整块贴字', () => {
    const { book, markId } = marked('这条想法');
    install([book]);
    const html = render('confirmdel', markId, anchor);

    expect(html).toContain('bzs-tb-stack');
    expect(html).toContain('bzs-del-bar');
    expect(html.indexOf('bzs-del-bar')).toBeLessThan(html.indexOf('class="bzs-tb"'));
    /* 工具条不换位置，还亮着「删除」 */
    expect(html).toContain('class="bzs-sbtn danger on" data-act="hldel"');
  });

  it('不再压遮罩、不再是大弹窗', () => {
    const { book, markId } = marked();
    install([book]);
    const html = render('confirmdel', markId, anchor);

    expect(html).not.toContain('bzs-scrim');
    expect(html).not.toContain('bzs-modal');
  });

  it('没有锚点（侧栏的 ×）仍走原来的确认弹窗', () => {
    const { book, markId } = marked();
    install([book]);
    const html = render('confirmdel', markId);

    expect(html).toContain('bzs-modal');
    expect(html).not.toContain('bzs-tb-stack');
  });

  it('书签删除也仍是弹窗：它没有工具条，确认条无处可贴', () => {
    const { book } = marked();
    install([book]);
    setState({
      ...DEFAULT_SHELL_STATE,
      bookId: 'b1',
      overlay: { kind: 'confirmdel', bookmarkId: 'k1', bookId: 'b1' },
    });
    expect(overlayHtml()).toContain('bzs-modal');
  });
});

/**
 * 想法全文（2026-11-09）：气泡只露一截，整篇点开一张只读弹窗。
 *
 * 500 / 1000 字的想法在气泡里滚得出来，但要通读、要抄，还是得有一张
 * 能滚的完整弹窗；它不进工具条那一列，也不跟浮层抢位置。
 */
describe('想法全文：单独一张只读弹窗', () => {
  const full = '这是一段很长的想法。'.repeat(30);

  it('打开 ideaall：遮罩弹窗里是完整想法，带标题与关闭', () => {
    const { book, markId } = marked(full);
    install([book]);
    setState({
      ...DEFAULT_SHELL_STATE,
      bookId: 'b1',
      overlay: { kind: 'ideaall', markId, bookId: 'b1' },
    });
    const html = overlayHtml();

    expect(html).toContain('bzs-modal');
    expect(html).toContain('bzs-idea-full');
    expect(html).toContain(full);
    expect(html).toContain('data-act="close"');
  });

  it('标注已经不在：给一句说明，不画空白弹窗', () => {
    const { book } = marked('想法');
    install([book]);
    setState({
      ...DEFAULT_SHELL_STATE,
      bookId: 'b1',
      overlay: { kind: 'ideaall', markId: 'gone', bookId: 'b1' },
    });
    expect(overlayHtml()).toContain('找不到这条标注');
  });
});


/**
 * 划线浮层里不出现知识的独立浮窗（2026-12-01 作者定）。
 *
 * 「查看名词 / 查看段落」只出现在文字工具条与侧栏划线列表；浮层里多一张
 * 小卡、或者把按钮塞进带「想」印章的气泡，都会被读成「名词写进了想法」。
 * 工具条上那颗是入口本身，允许出现。
 */
describe('划线浮层：不出现知识盒查看浮窗', () => {
  it('没有想法、只有链接：不画「想」气泡，也不出现独立查看浮窗', () => {
    flags.mobile = true;
    const { book, markId } = marked();
    book.notes.highlights[0].kb = [{ kind: 'term', path: '文献/心流.md', at: 1 }];
    install([book], true);
    const html = render('hltools', markId);
    expect(html).not.toContain('bzs-mark-bubble');
    expect(html).not.toContain('bzs-kbviews');
  });

  it('有想法 + 链接：气泡里只有想法，查看按钮不进气泡', () => {
    const { book, markId } = marked('我的想法');
    book.notes.highlights[0].kb = [{ kind: 'term', path: '文献/心流.md', at: 1 }];
    install([book], true);
    const html = render('hltools', markId);
    /* 气泡是三层 div：bubble > scroll > tx；整块里不许出现知识盒字样 */
    const bubble = html.match(/<div class="bzs-mark-bubble[^"]*">[\s\S]*?<\/div><\/div><\/div>/)?.[0] ?? '';
    expect(bubble).toContain('我的想法');
    expect(bubble).not.toContain('查看名词');
    expect(bubble).not.toContain('kbopen');
    /* 入口仍在工具条上（点它才走知识盒预览） */
    expect(html).toContain('data-act="hlterm"');
  });
});
