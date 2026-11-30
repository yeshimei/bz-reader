import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * 划词工具条 · 图标模式的悬停气泡（2026-11-30，作者要「和 Obsidian 内置的一样」）。
 *
 * 两条边界：
 *   · 只有图标模式挂——文字模式按钮上已经有字，再冒一条气泡是重复信息；
 *   · 只有桌面挂——手机上根本没有「悬停」，点一下反而会闪出提示（与头栏同口径）。
 *
 * 文案不另写一套字面量：就是按钮的可读名字（视觉隐藏文本那份），
 * 色点用颜色名。模板里只留 data-tip，气泡统一在挂载阶段由宿主接口挂上。
 */
const tipCalls = vi.hoisted(
  () => [] as Array<{ el: unknown; text: string; options?: { placement?: string; classes?: string[] } }>,
);
const platform = vi.hoisted(() => ({ isMobile: false }));

vi.mock('obsidian', () => ({
  setTooltip: (el: unknown, text: string, options?: { placement?: string; classes?: string[] }) => {
    tipCalls.push({ el, text, options });
  },
  setIcon: () => undefined,
  Platform: platform,
}));

import { setLocale, t } from '../src/i18n';
import { colorLabel } from '../src/data/notes';
import { MARK_ACTS, SELECTION_ACTS, toolbarHtml } from '../src/shell/text-toolbar';
import { hydrateToolbarIcons } from '../src/shell/toolbar-icons';
import { parseMiniHtml } from './helpers/dom-stub';

/** 迷你 DOM 只支持属性选择器——够 hydrate 的两轮遍历用 */
type MiniRoot = Element & { findAll: (selector: string) => HTMLElement[] };

function miniRoot(html: string): MiniRoot {
  const doc = parseMiniHtml(`<div>${html}</div>`);
  return doc.body as unknown as MiniRoot;
}

function hydrate(html: string): void {
  hydrateToolbarIcons(miniRoot(html));
}

const tips = (): string[] => tipCalls.map((c) => c.text);

beforeEach(() => {
  tipCalls.length = 0;
});
afterEach(() => {
  setLocale('zh');
  platform.isMobile = false;
});

describe('图标模式：每颗按钮都挂气泡', () => {
  it('色点在前、动作按钮在后，文案与可读名字一致（含「⋯」）', () => {
    hydrate(toolbarHtml({ marked: true, acts: MARK_ACTS, icon: true }));
    expect(tips()).toEqual([
      colorLabel('amber'),
      colorLabel('vermilion'),
      colorLabel('green'),
      colorLabel('blue'),
      '想法',
      '书摘',
      '复习',
      'AI',
      '双链',
      '复制',
      '删除',
    ]);
  });

  it('「⋯」按钮自己也有提示，菜单项保持文字、不再挂', () => {
    hydrate(toolbarHtml({ marked: true, compact: true, acts: MARK_ACTS, icon: true }));
    expect(tips().filter((x) => x === t('tool.more'))).toHaveLength(1);
    /* 菜单里那几项是文字，不该再冒一层气泡 */
    expect(tips()).not.toContain('AI');
    expect(tips()).not.toContain('删除');
  });

  it('已在复习：气泡跟着按钮换说法（「已排期 3 天」）', () => {
    hydrate(
      toolbarHtml({
        marked: true,
        acts: MARK_ACTS,
        icon: true,
        reviewPlanned: true,
        reviewDue: 'future',
        reviewDays: 3,
      }),
    );
    expect(tips()).toContain(`${t('tool.reviewScheduled')} ${t('tool.reviewDays', { n: '3' })}`);
  });

  it('重复补画不会把同一颗按钮挂两遍', () => {
    const root = miniRoot(toolbarHtml({ marked: false, acts: SELECTION_ACTS, icon: true }));
    hydrateToolbarIcons(root);
    const once = tipCalls.length;
    hydrateToolbarIcons(root);
    expect(tipCalls.length).toBe(once);
  });

  it('气泡向上弹、并带上抬层级的类：不挡选区，也不被插件浮层盖住', () => {
    hydrate(toolbarHtml({ marked: false, acts: SELECTION_ACTS, icon: true }));
    expect(tipCalls.length).toBeGreaterThan(0);
    expect(tipCalls.every((c) => c.options?.placement === 'top')).toBe(true);
    expect(tipCalls.every((c) => c.options?.classes?.includes('bzs-toolbar-tip'))).toBe(true);
  });
});

describe('不挂的两种情形', () => {
  it('文字模式一条都不挂——按钮上已经有字（色点也一样：作者定的是整条不冒气泡）', () => {
    hydrate(toolbarHtml({ marked: true, acts: MARK_ACTS }));
    expect(tips()).toEqual([]);
  });

  it('手机端图标模式也不挂——没有悬停，点了会闪出多余的一层', () => {
    platform.isMobile = true;
    hydrate(toolbarHtml({ marked: true, acts: MARK_ACTS, icon: true }));
    expect(tips()).toEqual([]);
  });

  it('空文案不挂，不给宿主送空气泡', () => {
    hydrate('<button type="button" class="bzs-sbtn" data-tip="">x</button>');
    expect(tips()).toEqual([]);
  });
});

describe('模板层：data-tip 就是按钮文字', () => {
  it('图标模式每颗按钮的 data-tip 与文字模式的可见文字逐字相同', () => {
    const text = toolbarHtml({ marked: false, acts: SELECTION_ACTS });
    const icon = toolbarHtml({ marked: false, acts: SELECTION_ACTS, icon: true });
    const textLabels = [...text.matchAll(/<button[^>]*class="bzs-sbtn[^"]*"[^>]*>([^<]*)<\/button>/g)].map(
      (m) => m[1],
    );
    const iconTips = [...icon.matchAll(/<button[^>]*class="bzs-sbtn[^"]*"[^>]*data-tip="([^"]*)"/g)].map(
      (m) => m[1],
    );
    expect(iconTips).toEqual(textLabels);
  });

  it('文字模式模板里没有 data-tip（气泡属性不落模板；色点也不留）', () => {
    expect(toolbarHtml({ marked: true, acts: MARK_ACTS })).not.toContain('data-tip=');
  });

  it('图标模式仍不写 aria-label / title（气泡只在挂载阶段挂）', () => {
    const html = toolbarHtml({ marked: true, acts: MARK_ACTS, icon: true });
    expect(html).not.toContain('aria-label=');
    expect(html).not.toContain(' title=');
  });
});

/**
 * 气泡只在「插进页面之后」挂，所以三条真实渲染路径都必须走带气泡的那个入口。
 * 这三处都是大文件、拖不进单元测试（要整套插件环境），用源码扫描当护栏——
 * 删掉任一调用点，这里会红。
 */
describe('三条渲染路径都走带气泡的入口', () => {
  it('划词条 / 点划线浮层 / 设置页工具条预览都调 hydrateToolbarIcons', () => {
    const files = ['../src/view/reader-view.ts', '../src/shell/overlay.ts', '../src/shell/shelf-panel.ts'];
    for (const f of files) {
      const src = readFileSync(new URL(f, import.meta.url), 'utf8');
      expect(src, f).toContain('hydrateToolbarIcons(');
    }
  });
});
