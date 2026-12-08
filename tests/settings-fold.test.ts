import { beforeEach, describe, expect, it, vi } from 'vitest';

/* 授权状态钉成「高级版」：折叠组与关于条都要在解锁态下渲染，才能看到
   徽章与全部出口；未解锁那几态由 settings-render.test.ts 管。 */
vi.mock('../src/data/entitlement', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/entitlement')>();
  return {
    ...actual,
    can: () => true,
    entitlement: () => ({
      tier: 'paid',
      unlocked: true,
      patron: false,
      license: 'BZR2.test-code',
    }),
    tierText: () => '高级版已激活',
  };
});

import { DEFAULT_PREFS } from '../src/data/prefs';
import { DEFAULT_SETTINGS } from '../src/data/settings';
import { FOLD_OPEN, viewSettings } from '../src/shell/render/settings';

const html = (mobile = false): string =>
  viewSettings({
    prefs: DEFAULT_PREFS,
    settings: DEFAULT_SETTINGS,
    pen: 'amber',
    hotkeys: [],
    version: '1.7.3',
    mobile,
  });

/** 截一个折叠组：从它的开标签（class 在 id 之前）到下一个组的开标签 */
function foldOf(out: string, id: string): string {
  const idAt = out.indexOf(`id="bz-set-${id}"`);
  expect(idAt, id).toBeGreaterThan(-1);
  const start = out.lastIndexOf('<div class="bzs-setgrp', idAt);
  expect(start, id).toBeGreaterThan(-1);
  const next = out.indexOf('<div class="bzs-setgrp', idAt + 10);
  return out.slice(start, next < 0 ? undefined : next);
}

describe('设置页折叠组', () => {
  beforeEach(() => FOLD_OPEN.clear());

  it('每个组头都能点：data-act="setfold" + 组名 + 项数 + 箭头', () => {
    const out = html();
    for (const id of ['ui', 'layout', 'look', 'eink', 'marks', 'data', 'pdf', 'tts', 'ai', 'bz', 'review', 'lic', 'header', 'keys']) {
      const g = foldOf(out, id);
      expect(g, id).toContain('data-act="setfold"');
      expect(g, id).toContain(`data-k="${id}"`);
      expect(g, id).toContain('bzs-foldchev');
      expect(g, id).toMatch(/bzs-foldnum">\d+</);
    }
  });

  it('项数是组内设置行数：版式组 7 行（字体 / 字号 / 行高 / 边距 / 对齐 / 方向 / 分栏之外还有三颗开关）', () => {
    const out = html();
    const g = foldOf(out, 'layout');
    const rows = (g.match(/class="bzs-setrow"/g) ?? []).length;
    expect(g).toContain(`bzs-foldnum">${rows}<`);
    expect(rows).toBeGreaterThanOrEqual(7);
  });

  it('默认全部收起：组头 aria-expanded=false，组体不露', () => {
    const out = html();
    expect(out).toMatch(/data-act="setfold" data-k="layout" aria-expanded="false"/);
    expect(out).not.toContain('bzs-setgrp bzs-fold is-open');
  });

  it('记住展开的组：重绘后那颗仍是展开态', () => {
    FOLD_OPEN.add('layout');
    const out = html();
    const g = foldOf(out, 'layout');
    expect(g).toContain('is-open');
    expect(g).toMatch(/aria-expanded="true"/);
    /* 别的组不受影响 */
    expect(foldOf(out, 'ui')).not.toContain('is-open');
  });

  it('组头前面挂一枚内置图标（svg 描边，不是 emoji / 字母）', () => {
    const out = html();
    const g = foldOf(out, 'layout');
    expect(g).toMatch(/bzs-foldico"><svg[^>]*>\s*<(path|rect|circle)/);
  });

  it('摘要报当前值：版式组写字体、字号与行高', () => {
    const g = foldOf(html(), 'layout');
    expect(g).toContain('bzs-foldsum');
    expect(g).toContain(`${DEFAULT_PREFS.fontSize}px`);
    expect(g).toContain(DEFAULT_PREFS.lineHeight.toFixed(1));
  });

  it('摘要取真值：授权组报身份，阅读页图标报项数', () => {
    const out = html();
    expect(foldOf(out, 'lic')).toContain('高级版已激活');
    const head = foldOf(out, 'header');
    expect(head).toMatch(/bzs-foldsum">\d+ 项/);
  });

  it('手机上不渲染快捷键组，但其余组照旧', () => {
    const out = html(true);
    expect(out).not.toContain('id="bz-set-keys"');
    expect(out).toContain('id="bz-set-layout"');
  });
});

describe('关于条（品牌头）', () => {
  /** 关于条 = 从它自己的开标签到第一个折叠组 */
  function about(out: string): string {
    const start = out.indexOf('class="bzs-setgrp wide bzs-about"');
    expect(start).toBeGreaterThan(-1);
    return out.slice(start, out.indexOf('id="bz-set-', start));
  }

  it('logo 是图标，不是「bz」字母块', () => {
    const g = about(html());
    expect(g).toMatch(/bzs-about-logo"><svg[^>]*>\s*<(path|rect|circle)/);
    /* 字母 logo 那版写的是 <span class="logo">bz</span>，不许再出现 */
    expect(g).not.toMatch(/class="logo"[^>]*>bz</);
  });

  it('品牌名、版本号与授权徽章都在同一行', () => {
    const g = about(html());
    expect(g).toContain('<b>bz Reader</b>');
    expect(g).toContain('v1.7.3');
    expect(g).toContain('高级版');
  });

  it('五个出口都在：GitHub / 视频 / 群 / 支持 / 更新日志', () => {
    const g = about(html());
    for (const act of ['aboutgithub', 'aboutvideo', 'copygroup', 'support', 'changelog']) {
      expect(g, act).toContain(`data-act="${act}"`);
    }
  });
});
