import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDomStub } from './helpers/dom-stub';
import { makeApp, makeReaderView } from './helpers/plugin-harness';

/**
 * 手机上不提供的功能（2026-11-11 → 2026-12-22 并排/对照书籍已放开）：
 *   · 朗读 —— 手机浏览器内核没有稳定的语音合成通道，真机上按了不出声（已放开）；
 *   · 版式里的「栏数」—— 引擎的竖屏规则写死单栏，选双栏等于没选；
 *   · 设置页「快捷键」组 —— 点一行打开的是桌面的快捷键面板，手机没有这一页。
 *
 * 2026-12-22 起并排对照 / 对照书籍在手机上也提供，阅读区改成上下分屏；
 * 这里钉住的是其余入口仍按设备收起，以及并排两项不再被隐藏。
 */

const { flags } = vi.hoisted(() => ({ flags: { mobile: false, shell: false } }));

vi.mock('../src/core/mobile', () => ({
  isMobileEnv: () => flags.mobile,
  /* 「手机形态」：真机恒等于 mobile，桌面开 force-mobile 时只 shell 为真 */
  isMobileShell: () => flags.mobile || flags.shell,
  isIosEnv: () => false,
  LIBRARY_WIDE: 1000,
  isCompactLibrary: () => false,
}));

import { DEFAULT_PREFS } from '../src/data/prefs';
import { DEFAULT_SETTINGS } from '../src/data/settings';
import { COMMANDS } from '../src/plugin-commands';
import { typographyFormHtml } from '../src/shell/overlay';
import { viewSettings } from '../src/shell/render/settings';
import {
  availableActions,
  headerActionsFor,
  headerOverflowFor,
  MOBILE_HIDDEN_ACTIONS,
} from '../src/view/header-actions';
let uninstall: () => void = () => undefined;

beforeEach(() => {
  uninstall = installDomStub();
});

afterEach(() => {
  uninstall();
  flags.mobile = false;
  flags.shell = false;
  vi.restoreAllMocks();
});

const settingsHtml = (mobile: boolean): string =>
  viewSettings({
    prefs: DEFAULT_PREFS,
    settings: DEFAULT_SETTINGS,
    pen: 'amber',
    hotkeys: [],
    version: '1.1.1',
    mobile,
  });

describe('动作清单：手机不再收起并排与对照书籍', () => {
  it('隐藏清单为空（朗读与并排两项手机都放开）', () => {
    expect([...MOBILE_HIDDEN_ACTIONS].sort()).toEqual([]);
  });

  it('availableActions：手机与桌面一样有并排、对照书籍、朗读', () => {
    const phone = availableActions(true);
    expect(phone).toContain('para');
    expect(phone).toContain('paraBook');
    expect(phone).toContain('tts');

    const desk = availableActions(false);
    expect(desk).toContain('para');
    expect(desk).toContain('paraBook');
    expect(desk).toContain('tts');
  });

  it('头栏：手机露出前三颗，并排与对照书籍折进 ⋮ 而不是消失', () => {
    const shown = headerActionsFor(true);
    const overflow = headerOverflowFor(true);
    for (const id of ['para', 'paraBook'] as const) {
      expect(shown).not.toContain(id);
      expect(overflow, id).toContain(id);
    }
    /* 名额让给还能用的：目录 / 版式 / 搜索之后是书签 */
    expect(overflow[0]).toBe('mark');
  });

  it('用户自己排过序、把并排放到第一位：手机上按用户顺序排第一', () => {
    const cfg = { order: ['para', 'tts', 'paraBook', 'mark'], hidden: [] };
    const shown = headerActionsFor(true, cfg);
    expect(shown).toEqual(['para', 'tts', 'paraBook']);
  });

  it('桌面端：默认清单与顺序原样', () => {
    expect(headerActionsFor(false)).toEqual([
      'toc',
      'type',
      'search',
      'mark',
      'history',
      'para',
      'paraBook',
      'tts',
      'bookmap',
      'guide',
      'immersive',
      'library',
    ]);
  });
});

describe('阅读页 ⋮ 菜单：手机上也提供并排与对照书籍', () => {
  /** 菜单替身：只记标题，够判断「有没有这一项」 */
  function menuTitles(view: unknown): string[] {
    const titles: string[] = [];
    const item = {
      setTitle(t?: string): unknown {
        if (t) titles.push(t);
        return item;
      },
      setIcon: () => item,
      setChecked: () => item,
      setDisabled: () => item,
      onClick: () => item,
    };
    const menu = {
      addItem(fn: (i: typeof item) => void): unknown {
        fn(item);
        return menu;
      },
      addSeparator: () => menu,
      showAtPosition: () => menu,
    };
    (view as { onPaneMenu(menu: unknown, source: string): void }).onPaneMenu(menu, '');
    return titles;
  }

  it('手机上菜单里有并排 / 对照书籍，朗读与目录也在', () => {
    flags.mobile = true;
    const app = makeApp();
    const { view } = makeReaderView(app);
    (view as unknown as { book: unknown }).book = {
      id: 'b1',
      meta: { title: '书' },
      reading: { position: {} },
      notes: { highlights: [], excerpts: [], bookmarks: [] },
    };
    (view as unknown as { host: unknown }).host = { isPdf: false, pdfUi: null };

    const titles = menuTitles(view);
    expect(titles.length).toBeGreaterThan(0);
    expect(titles).toContain('并排对照');
    expect(titles.some((s) => s.startsWith('对照书籍'))).toBe(true);
    /* 朗读 2026-11-13 起手机也有：换成音频播放，不再依赖系统语音内核 */
    expect(titles).toContain('朗读（r）');
    expect(titles).toContain('目录（s）');
  });

  it('桌面上两项还在', () => {
    const app = makeApp();
    const { view } = makeReaderView(app);
    (view as unknown as { book: unknown }).book = {
      id: 'b1',
      meta: { title: '书' },
      reading: { position: {} },
      notes: { highlights: [], excerpts: [], bookmarks: [] },
    };
    (view as unknown as { host: unknown }).host = { isPdf: false, pdfUi: null };

    const titles = menuTitles(view);
    expect(titles).toContain('并排对照');
    expect(titles).toContain('朗读（r）');
  });
});

describe('排版浮层：手机上不出现「栏数」', () => {
  it('手机：没有分栏这一行', () => {
    const html = typographyFormHtml(true);
    expect(html).not.toContain('栏数');
    expect(html).not.toContain('data-k="columns"');
    /* 别的照样在：字号 / 行距 / 边距 / 方向 / 翻页 */
    expect(html).toContain('data-k="fontSize"');
    expect(html).toContain('data-k="layout"');
    expect(html).toContain('data-k="flow"');
  });

  it('桌面：分栏还在', () => {
    const html = typographyFormHtml(false);
    expect(html).toContain('栏数');
    expect(html).toContain('data-k="columns"');
  });
});

describe('设置页：手机上只收快捷键', () => {
  it('手机：没有快捷键组；朗读组照常给（手机也听书）', () => {
    const html = settingsHtml(true);
    expect(html).not.toContain('data-act="hotkey"');
    expect(html).toContain('data-k="ttsRate"');
    expect(html).toContain('data-k="ttsFollow"');
    /* 2026-11-14 二轮：引擎从 seg 换成三张卡，手机上照样给（本地可填局域网地址） */
    expect(html).toContain('data-act="ttsengine"');
    expect(html).toContain('data-v="local"');
    expect(html).not.toContain('data-k="columns"');
  });

  it('手机：别的组照旧（阅读版式、界面与外观、PDF、导出与模板、数据、AI、授权）', () => {
    const html = settingsHtml(true);
    expect(html).toContain('data-k="fontSize"');
    expect(html).toContain('data-k="lineHeight"');
    expect(html).toContain('data-k="pdfFlow"');
    expect(html).toContain('data-k="exportComments"');
    expect(html).toContain('data-act="backup"');
    expect(html).toContain('data-role="license"');
  });

  it('手机：「阅读页图标」里并排与对照书籍都和桌面一样可排可隐', () => {
    const html = settingsHtml(true);
    expect(html).toContain('data-act="headermove" data-k="para"');
    expect(html).toContain('data-act="headermove" data-k="paraBook"');
    expect(html).toContain('data-act="headermove" data-k="toc"');
    expect(html).toContain('data-act="headermove" data-k="tts"');
  });

  it('桌面：朗读、分栏、快捷键表都还在', () => {
    const html = settingsHtml(false);
    /* hotkeys 传的是空数组，所以按键行本身不渲染；快捷键表容器在就说明整块
       还在（2026-12-28 分组重排后它与阅读页图标同住「界面控件」组） */
    expect(html).toContain('<h3>界面控件</h3>');
    expect(html).toContain('class="bzs-keys"');
    expect(html).toContain('data-k="ttsRate"');
    expect(html).toContain('data-k="columns"');
    expect(html).toContain('data-act="headermove" data-k="para"');
  });
});

describe('命令面板：手机上朗读命令也注册', () => {
  it('朗读命令不再标「手机不提供」，也没有别的命令被误标', () => {
    const tts = COMMANDS.find((c) => c.id === 'tts');
    expect(tts?.mobileDisabled).toBeUndefined();
    expect(COMMANDS.filter((c) => c.mobileDisabled).map((c) => c.id)).toEqual([]);
  });
});

/**
 * 手机形态 ≠ 真实设备（2026-11-11）。
 *
 * 桌面开 force-mobile 验收手机布局时，`isMobileEnv()` 仍是 false、
 * `isMobileShell()` 为 true。上一版拿真实设备判，结果「隐藏生没生效」
 * 只能在真机上看，一轮几分钟——现在入口可见性统一看手机形态。
 * 露几颗仍只看真实设备（开着 force-mobile 的桌面窗口放得下 12 颗，
 * 不该收成 3 颗）。
 */
describe('手机形态（桌面 force-mobile 验收）也要收起', () => {
  it('设置页：不带 mobile 参数时收起快捷键表与分栏，朗读组照常', () => {
    flags.shell = true;
    const html = viewSettings({
      prefs: DEFAULT_PREFS,
      settings: DEFAULT_SETTINGS,
      pen: 'amber',
      hotkeys: [],
      version: '1.1.1',
    });
    expect(html).toContain('data-k="ttsRate"');
    expect(html).toContain('data-k="ttsFollow"');
    expect(html).not.toContain('data-k="columns"');
    expect(html).not.toContain('class="bzs-keys"');
  });

  it('排版浮层：不带 mobile 参数时按手机形态收起「栏数」', () => {
    flags.shell = true;
    expect(typographyFormHtml()).not.toContain('data-k="columns"');
  });

  it('头栏：并排与对照书籍保留，朗读保留，共十二颗', () => {
    flags.shell = true;
    const shown = headerActionsFor(false, null, false, true);
    expect(shown).toContain('para');
    expect(shown).toContain('paraBook');
    expect(shown).toContain('tts');
    expect(shown).toHaveLength(12);
    /* 不传第 4 参的老调用点：仍按桌面全套走 */
    expect(headerActionsFor(false, null)).toHaveLength(12);
  });
});

/**
 * 朗读组的位置（2026-11-11 用户要求）：紧挨在 AI 组正上方。
 * 2026-12-02 单列折叠之后不再分左右列，改用组标题的先后顺序钉位置。
 */
describe('朗读组排在 AI 之上', () => {
  it('朗读紧跟 AI 前面：两组之间不再夹别的组', () => {
    const out = settingsHtml(false);
    const ttsAt = out.indexOf('<h3>朗读</h3>');
    const aiAt = out.indexOf('<h3>AI 助手</h3>');
    expect(ttsAt).toBeGreaterThan(-1);
    expect(aiAt).toBeGreaterThan(ttsAt);
    const between = out.slice(ttsAt, aiAt);
    expect(between.match(/<h3>/g) ?? []).toHaveLength(1);
    /* 朗读在 PDF / 漫画之后：PDF 属于「本机设置」，朗读属于「接服务」 */
    expect(ttsAt).toBeGreaterThan(out.indexOf('<h3>PDF</h3>'));
  });
});
