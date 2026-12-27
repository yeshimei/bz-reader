import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { installDomStub } from './helpers/dom-stub';
import { DEFAULT_PREFS, gatedPrefs, normalizePrefs } from '../src/data/prefs';
import { DEFAULT_SETTINGS } from '../src/data/settings';
import { buildChapterCSS } from '../src/engine/theme';
import { EINK_BODY_CLASS, applyEinkMode, einkActive } from '../src/shell/eink';
import { viewSettings } from '../src/shell/render/settings';

/**
 * 墨水屏模式（2026-12-09，高级版）
 *
 * 三件事必须钉住：
 *   · 偏好只认显式 true，老数据升级后不会突然变黑白；
 *   · 到期后 gatedPrefs 把它落回 false，书页自己回到普通渲染；
 *   · 书页 CSS 是纯黑白 + 图像转灰，不再读强调色。
 */

let restore: () => void = () => undefined;
beforeAll(() => {
  restore = installDomStub();
});
afterAll(() => restore());

describe('墨水屏偏好', () => {
  it('默认关，老数据没有这一项也是关', () => {
    expect(DEFAULT_PREFS.eink).toBe(false);
    expect(normalizePrefs({}).eink).toBe(false);
    expect(normalizePrefs({ fontSize: 20 }).eink).toBe(false);
  });

  it('只认显式 true，脏值一律当关', () => {
    expect(normalizePrefs({ eink: true }).eink).toBe(true);
    expect(normalizePrefs({ eink: '1' } as unknown as Record<string, unknown>).eink).toBe(false);
    expect(normalizePrefs({ eink: 1 } as unknown as Record<string, unknown>).eink).toBe(false);
  });

  it('到期后落回普通渲染，存着的开关不动', () => {
    const on = normalizePrefs({ eink: true, layout: 'vertical' });
    const eff = gatedPrefs(on, false);
    expect(eff.eink).toBe(false);
    expect(eff.layout).toBe('horizontal');
    expect(on.eink).toBe(true);
  });

  it('已解锁时原样保留', () => {
    const on = normalizePrefs({ eink: true });
    expect(gatedPrefs(on, true)).toEqual(on);
  });
});

describe('墨水屏书页 CSS', () => {
  it('纯黑白：正文 #000、底 #fff，强调色不再读铜金', () => {
    const css = buildChapterCSS(normalizePrefs({ eink: true, accent: 'copper' }));
    expect(css).toContain('background: #ffffff !important');
    expect(css).toContain('color: #000000 !important');
    expect(css).toContain('background: #000000 !important');
    expect(css).not.toContain('#9a7434');
  });

  it('图像转灰，不做反相', () => {
    const css = buildChapterCSS(normalizePrefs({ eink: true }));
    expect(css).toContain('grayscale(1)');
    expect(css).not.toContain('invert(1)');
  });

  it('动效归零、选中反白', () => {
    const css = buildChapterCSS(normalizePrefs({ eink: true }));
    expect(css).toContain('animation: none !important');
    expect(css).toContain('transition: none !important');
    expect(css).toContain('::selection');
    expect(css).toContain('scroll-behavior: auto');
  });

  it('深色宿主：反相成黑底白字，但仍是纯色', () => {
    document.body.classList.add('theme-dark');
    try {
      const css = buildChapterCSS(normalizePrefs({ eink: true }));
      expect(css).toContain('background: #000000 !important');
      expect(css).toContain('color: #ffffff !important');
    } finally {
      document.body.classList.remove('theme-dark');
    }
  });

  it('关掉就是原来的跟随宿主，不受影响', () => {
    const css = buildChapterCSS(normalizePrefs({ eink: false }));
    expect(css).not.toContain('grayscale(1)');
    expect(css).not.toContain('::selection');
  });
});

describe('body 类名', () => {
  it('打开挂上、关闭摘掉', () => {
    applyEinkMode(true);
    expect(document.body.classList.contains(EINK_BODY_CLASS)).toBe(true);
    applyEinkMode(false);
    expect(document.body.classList.contains(EINK_BODY_CLASS)).toBe(false);
  });

  it('开关没开就不算激活（不读授权也不抛错）', () => {
    expect(einkActive({ eink: false })).toBe(false);
    expect(einkActive(null)).toBe(false);
  });
});

describe('设置页 · 墨水屏并入界面与外观组', () => {
  const settingsHtml = (eink: boolean): string =>
    viewSettings({
      prefs: normalizePrefs({ eink }),
      settings: DEFAULT_SETTINGS,
      pen: 'amber',
      hotkeys: [],
    });

  /** 截一个折叠组：从它的开标签到下一个组的开标签 */
  function groupOf(out: string, id: string): string {
    const idAt = out.indexOf(`id="bz-set-${id}"`);
    expect(idAt, id).toBeGreaterThan(-1);
    const start = out.lastIndexOf('<div class="bzs-setgrp', idAt);
    const next = out.indexOf('<div class="bzs-setgrp', idAt + 10);
    return out.slice(start, next < 0 ? undefined : next);
  }

  /* 2026-12-28 设置页分组重排：墨水屏从 2026-12-09 起单独成组，现在并回
     「界面与外观」，与语言、强调色同一组。 */
  it('并进界面与外观组，不再单独成组', () => {
    const out = settingsHtml(true);
    expect(out).not.toContain('id="bz-set-eink"');
    expect(groupOf(out, 'ui')).toContain('data-act="preftoggle" data-k="eink"');
  });

  it('组头摘要报语言 · 强调色或墨水屏，展开后有一句边界说明', () => {
    expect(groupOf(settingsHtml(true), 'ui')).toContain('bzs-foldsum">跟随 Obsidian · 墨水屏</span>');
    expect(groupOf(settingsHtml(false), 'ui')).toContain('bzs-foldsum">跟随 Obsidian · 铜金</span>');
    expect(groupOf(settingsHtml(false), 'ui')).toContain('零动效');
  });
});

describe('墨水屏 · 划词工具条样式', () => {
  const css = readFileSync(new URL('../src/shell/styles/eink.css', import.meta.url), 'utf8');

  it('覆盖壳层之外的划词条与「⋯」菜单', () => {
    for (const selector of ['.bzs-selbar[class]', '.bzs-tb[class]', '.bzs-tb-more[class]']) {
      expect(css, selector).toContain(selector);
    }
    /* 构建会给非 body 开头的选择器补 `.bzs-shell `；写成 html body… 必失效 */
    expect(css).not.toMatch(/^html /m);
  });

  it('色点转灰、悬停不放大，选中环只用黑白', () => {
    expect(css).toContain('filter: grayscale(1) contrast(1.25)');
    expect(css).toContain('transform: none');
    expect(css).toContain('0 0 0 2.5px #ffffff, 0 0 0 4px #000000');
  });

  it('仍然没有 !important', () => {
    expect(css).not.toMatch(/!\s*important/);
  });
});
