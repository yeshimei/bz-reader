import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TOOLBAR_ORDER,
  TOOLBAR_ACT_IDS,
  defaultToolbarLayout,
  normalizeToolbarLayout,
} from '../src/data/toolbar-prefs';
import { t } from '../src/i18n';
import { toolbarHtml, toolbarLayout } from '../src/shell/text-toolbar';

/**
 * 划词工具条自定义（2026-11-29，QQ 群反馈）。
 *
 * 用户要的不只是「换位置」，而是「不用的东西别出现」——所以每颗按钮有
 * 三态：条上 / ⋯ 里 / 关闭。桌面与手机各存一份 ReaderPrefs，天然独立。
 */

const acts = (list: { act: string }[]): string[] => list.map((i) => i.act);
const labels = (list: { key: string }[]): string[] => list.map((i) => t(i.key));

describe('toolbar-prefs · 默认值', () => {
  it('可配置八颗，顺序即现状：想法 / 书摘 / 复习 / AI / 名词 / 段落 / 双链 / 复制', () => {
    expect([...TOOLBAR_ACT_IDS]).toEqual(['idea', 'quote', 'review', 'ai', 'term', 'passage', 'bilink', 'copy']);
    expect([...DEFAULT_TOOLBAR_ORDER]).toEqual([...TOOLBAR_ACT_IDS]);
  });

  it('默认全部「条上」', () => {
    const d = defaultToolbarLayout();
    expect(d.slots).toEqual({});
    expect(d.order).toEqual([...DEFAULT_TOOLBAR_ORDER]);
  });
});

describe('normalizeToolbarLayout · 老数据与脏数据', () => {
  it('没有这一项时拿到全套默认（升级后外观不变）', () => {
    expect(normalizeToolbarLayout(undefined)).toEqual(defaultToolbarLayout());
    expect(normalizeToolbarLayout(null)).toEqual(defaultToolbarLayout());
  });

  it('未知动作丢弃、重复只留一次', () => {
    const n = normalizeToolbarLayout({ order: ['copy', 'nope', 'idea', 'copy'], slots: {}, maxBar: 3 });
    expect(n.order.slice(0, 2)).toEqual(['copy', 'idea']);
    expect(n.order).not.toContain('nope');
    expect(n.order.filter((a) => a === 'copy')).toHaveLength(1);
  });

  it('用户顺序里没有的已知动作补在末尾（新版本加按钮不丢）', () => {
    const n = normalizeToolbarLayout({ order: ['copy'] });
    expect(n.order[0]).toBe('copy');
    for (const act of TOOLBAR_ACT_IDS) expect(n.order).toContain(act);
    expect(n.order).toHaveLength(TOOLBAR_ACT_IDS.length);
  });

  it('三态只认 bar / more / off，别的值当「条上」', () => {
    const n = normalizeToolbarLayout({
      order: [...DEFAULT_TOOLBAR_ORDER],
      slots: { idea: 'off', quote: 'more', ai: 'weird' },
    });
    expect(n.slots.idea).toBe('off');
    expect(n.slots.quote).toBe('more');
    expect(n.slots.ai).toBeUndefined();
  });

  it('旧数据里遗留的 maxBar 直接忽略（手机端已固定三颗）', () => {
    expect(normalizeToolbarLayout({ maxBar: 5 })).toEqual(defaultToolbarLayout());
  });
});

describe('toolbarLayout · 三态', () => {
  const layout = (slots: Record<string, 'bar' | 'more' | 'off'>) => ({
    ...defaultToolbarLayout(),
    slots: slots as never,
  });

  it('关闭的按钮连 ⋯ 都不进', () => {
    const l = toolbarLayout({ marked: true, layout: layout({ review: 'off' }) });
    expect(acts(l.visible)).not.toContain('review');
    expect(acts(l.overflow)).not.toContain('review');
  });

  it('收进 ⋯ 的按钮不占胶囊，但菜单里有', () => {
    const l = toolbarLayout({ marked: true, layout: layout({ review: 'more' }) });
    expect(acts(l.visible)).not.toContain('review');
    expect(acts(l.overflow)).toContain('review');
  });

  it('关掉复习后 AI 顶上第三位（群友的原话：想用 AI 替换掉复习）', () => {
    const l = toolbarLayout({ marked: false, compact: true, layout: layout({ review: 'off' }) });
    expect(labels(l.visible)).toEqual(['想法', '书摘', 'AI']);
  });
});

describe('toolbarLayout · 顺序与两套独立', () => {
  it('按用户顺序排', () => {
    const desktop = {
      ...defaultToolbarLayout(),
      order: ['copy', 'ai', 'idea', 'quote', 'review', 'term', 'passage', 'bilink'] as never,
    };
    const l = toolbarLayout({ marked: false, kb: true, layout: desktop });
    expect(labels(l.visible)).toEqual(['复制', 'AI', '想法', '书摘', '复习', '存为名词', '存为段落', '双链']);
  });

  it('一份布局只影响自己那次调用（桌面与手机各取各的 prefs 槽）', () => {
    const desktop = { ...defaultToolbarLayout(), order: ['copy', 'idea'] as never };
    const mobile = { ...defaultToolbarLayout(), order: ['ai', 'idea', 'copy'] as never };
    expect(labels(toolbarLayout({ marked: false, layout: desktop }).visible).slice(0, 2)).toEqual(['复制', '想法']);
    expect(labels(toolbarLayout({ marked: false, compact: true, layout: mobile }).visible).slice(0, 2)).toEqual([
      'AI',
      '想法',
    ]);
  });

  it('手机固定前三颗，颗数不可调；顺序仍由用户决定', () => {
    const l = toolbarLayout({ marked: false, compact: true, layout: defaultToolbarLayout() });
    expect(labels(l.visible)).toEqual(['想法', '书摘', '复习']);
    expect(labels(l.overflow).slice(0, 2)).toEqual(['AI', '双链']);
    /* 用户把「复制」排到第一：手机上也只看前三颗，第四颗起进 ⋯ */
    const copyFirst = { ...defaultToolbarLayout(), order: ['copy', 'idea', 'quote', 'review'] as never };
    const m = toolbarLayout({ marked: false, compact: true, layout: copyFirst });
    expect(labels(m.visible)).toEqual(['复制', '想法', '书摘']);
    expect(labels(m.overflow).slice(0, 1)).toEqual(['复习']);
  });

  it('手机端没有「⋯」这一档：旧数据里的 more 按「条上」排', () => {
    const layout = { ...defaultToolbarLayout(), slots: { quote: 'more' } };
    const l = toolbarLayout({ marked: false, compact: true, layout });
    /* 「书摘」是第二颗：手机上仍占条上，不被「⋯」吞掉 */
    expect(labels(l.visible)).toEqual(['想法', '书摘', '复习']);
    expect(labels(l.overflow)).not.toContain('书摘');
  });

  it('删除永远最后：桌面在胶囊末尾，手机在 ⋯ 末尾', () => {
    const desktop = toolbarLayout({ marked: true, layout: defaultToolbarLayout() });
    expect(desktop.visible.at(-1)?.act).toBe('del');
    const mobile = toolbarLayout({ marked: true, compact: true, layout: defaultToolbarLayout() });
    expect(mobile.overflow.at(-1)?.act).toBe('del');
  });

  it('关闭的项在桌面窄窗里也不回来（窄窗兜底不改用户意图）', () => {
    const l = toolbarLayout({
      marked: false,
      kb: true,
      narrow: true,
      layout: { ...defaultToolbarLayout(), slots: { term: 'off' } },
    });
    expect(acts(l.visible)).not.toContain('term');
    expect(acts(l.overflow)).not.toContain('term');
  });
});

describe('toolbarLayout · 框选场景', () => {
  it('关掉想法后，PDF 框选工具条也不再出现想法', () => {
    const l = toolbarLayout({
      marked: false,
      only: ['ocr', 'idea', 'bilink'],
      layout: { ...defaultToolbarLayout(), slots: { idea: 'off' } },
    });
    expect(acts(l.visible)).toEqual(['ocr', 'bilink']);
  });

  it('识别不受排序影响，仍在最左', () => {
    const l = toolbarLayout({
      marked: false,
      only: ['ocr', 'idea', 'bilink'],
      layout: { ...defaultToolbarLayout(), order: ['copy', 'idea', 'ocr'] as never },
    });
    expect(l.visible[0].act).toBe('ocr');
  });
});

describe('toolbarHtml · 自定义布局', () => {
  it('关闭的项在 HTML 里一个 data-act 都不留', () => {
    const html = toolbarHtml({
      marked: true,
      layout: { ...defaultToolbarLayout(), slots: { review: 'off' } },
    });
    expect(html).not.toContain('hlreview');
    expect(html).not.toContain('>复习<');
  });

  it('⋯ 里只放用户收进去的项', () => {
    const html = toolbarHtml({
      marked: true,
      layout: { ...defaultToolbarLayout(), slots: { review: 'more' } },
    });
    const menu = [...html.matchAll(/class="bzs-tb-mi[^"]*"[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
    expect(menu).toEqual(['复习']);
  });

  it('不传布局时与老版本完全一样（老调用点不用改也能跑）', () => {
    const html = toolbarHtml({ marked: false });
    expect([...html.matchAll(/data-act="(sel(?!pen)\w*)"/g)].map((m) => m[1])).toEqual([
      'selidea',
      'selquote',
      'selreview',
      'selai',
      'selbilink',
      'selcopy',
    ]);
  });
});
