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
    for (const id of ['ui', 'layout', 'read', 'ctl', 'marks', 'export', 'pdf', 'ocr', 'manga', 'tts', 'ai', 'bz', 'review', 'home', 'data', 'lic', 'keys', 'header']) {
      const g = foldOf(out, id);
      expect(g, id).toContain('data-act="setfold"');
      expect(g, id).toContain(`data-k="${id}"`);
      expect(g, id).toContain('bzs-foldchev');
      expect(g, id).toMatch(/bzs-foldnum">\d+</);
    }
  });

  it('项数是组内设置行数：阅读版式组 8 行（字体 / 字号 / 行高 / 段间距 / 边距 / 对齐 / 方向 / 分栏）', () => {
    const out = html();
    const g = foldOf(out, 'layout');
    const rows = (g.match(/class="bzs-setrow"/g) ?? []).length;
    expect(g).toContain(`bzs-foldnum">${rows}<`);
    expect(rows).toBe(8);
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

  it('摘要取真值：授权组报身份，划词工具条报工具条样式，阅读页图标报图标项数，快捷键报快捷键项数', () => {
    const out = html();
    expect(foldOf(out, 'lic')).toContain('高级版已激活');
    expect(foldOf(out, 'ctl')).toContain('工具条样式 · 文字');
    expect(foldOf(out, 'header')).toContain('16 项');
    expect(foldOf(out, 'keys')).toContain('0 项');
  });

  it('手机上不渲染快捷键表与快捷键组，阅读页图标组留在末尾', () => {
    const out = html(true);
    expect(out).not.toContain('class="bzs-keys"');
    expect(out).not.toContain('id="bz-set-keys"');
    expect(out).toContain('id="bz-set-ctl"');
    expect(out).toContain('id="bz-set-header"');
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

/**
 * 设置页分组重排（2026-12-28）：按定稿原型把原有设置项归成 16 组，
 * 只调分组与顺序，不加用户可编辑分组 / 改名 / 拖动。
 */
describe('设置页分组重排', () => {
  const render = (
    over: { prefs?: Partial<typeof DEFAULT_PREFS>; settings?: Partial<typeof DEFAULT_SETTINGS>; mobile?: boolean } = {},
  ): string =>
    viewSettings({
      prefs: { ...DEFAULT_PREFS, ...over.prefs },
      settings: { ...DEFAULT_SETTINGS, ...over.settings },
      pen: 'amber',
      hotkeys: [{ id: 'bz-reader:page-next', label: '下一页', keys: [], builtin: '→' }],
      version: '1.10.0',
      mobile: over.mobile === true,
    });

  const idsOf = (out: string): string[] =>
    [...out.matchAll(/data-act="setfold" data-k="([a-z]+)"/g)].map((m) => m[1]);

  it('18 个折叠组：界面控件拆成划词工具条 / 阅读页图标 / 快捷键，后两者排到最后；外观 / 墨水屏不再独立成组', () => {
    const out = render();
    expect(idsOf(out)).toEqual([
      'ui',
      'layout',
      'read',
      'ctl',
      'marks',
      'export',
      'pdf',
      'ocr',
      'manga',
      'tts',
      'ai',
      'bz',
      'review',
      'home',
      'data',
      'lic',
      'keys',
      'header',
    ]);
    for (const gone of ['look', 'eink']) {
      expect(out, gone).not.toContain(`id="bz-set-${gone}"`);
    }
    expect(out).not.toContain('<h3>界面控件</h3>');
  });

  it('界面与外观：语言、强调色、墨水屏同组；摘要报语言 · 强调色，墨水屏开着报墨水屏', () => {
    const g = foldOf(render(), 'ui');
    expect(g).toContain('data-act="setlang"');
    expect(g).toContain('data-k="accent"');
    expect(g).toContain('data-act="preftoggle" data-k="eink"');
    expect(g).toContain('bzs-foldsum">跟随 Obsidian · 铜金</span>');
    const eink = foldOf(render({ prefs: { eink: true } }), 'ui');
    expect(eink).not.toContain('data-k="accent"');
    expect(eink).toContain('data-act="preftoggle" data-k="eink"');
    expect(eink).toContain('bzs-foldsum">跟随 Obsidian · 墨水屏</span>');
  });

  it('阅读交互：四颗阅读开关 + 页码 / 章节小标 / 脚注；摘要报页码档位', () => {
    const g = foldOf(render(), 'read');
    for (const k of ['desktopTapTurn', 'pageAnimation', 'imageZoom', 'keepAwake', 'chapterLabel']) {
      expect(g, k).toContain(`data-k="${k}"`);
    }
    expect(g).toContain('data-k="pageLabel"');
    expect(g).toContain('data-k="footnote"');
    expect(g).toContain('bzs-foldsum">阅读页页码 · 全书</span>');
  });

  it('划词工具条：工具条样式 + 划词工具栏留在原位；摘要报当前工具条样式', () => {
    const g = foldOf(render(), 'ctl');
    expect(g).toContain('<h3>划词工具条</h3>');
    expect(g).toContain('data-k="toolbarStyle"');
    expect(g).toContain('class="bzs-tbrows"');
    expect(g).toContain('bzs-foldsum">工具条样式 · 文字</span>');
    expect(g).not.toContain('class="bzs-icrows"');
    expect(g).not.toContain('class="bzs-keys"');
    const icon = foldOf(render({ prefs: { toolbarStyle: 'icon' } }), 'ctl');
    expect(icon).toContain('bzs-foldsum">工具条样式 · 图标</span>');
  });

  it('阅读页图标独立成组、排在最后：开关控制 16 项，摘要报项数，手机也保留', () => {
    const g = foldOf(render(), 'header');
    expect(g).toContain('<h3>阅读页图标</h3>');
    expect(g).toContain('class="bzs-icrows"');
    expect(g).toContain('data-act="headertoggle"');
    expect(g).not.toContain('class="bzs-keys"');
    expect(g).toContain('bzs-foldsum">16 项</span>');
    const rows = (g.match(/class="(?:bzs-setrow|bzs-tbrow|bzs-icrow|bzs-keyrow)(?=[" ])/g) ?? []).length;
    expect(rows).toBe(16);
    expect(g).toContain(`bzs-foldnum">${rows}<`);
    const mobile = foldOf(render({ mobile: true }), 'header');
    expect(mobile).toContain('class="bzs-icrows"');
    expect(mobile).toContain('bzs-foldsum">16 项</span>');
  });

  it('快捷键独立成组、排在授权之后倒数第二：桌面有 28 行，手机整组不出现', () => {
    const out = render();
    const g = foldOf(out, 'keys');
    expect(g).toContain('<h3>快捷键</h3>');
    expect(g).toContain('class="bzs-keys"');
    expect(g).toContain('bzs-foldsum">1 项</span>');
    const rows = (g.match(/class="(?:bzs-setrow|bzs-tbrow|bzs-icrow|bzs-keyrow)(?=[" ])/g) ?? []).length;
    expect(rows).toBe(1);
    expect(out.indexOf('id="bz-set-keys"')).toBeGreaterThan(out.indexOf('id="bz-set-lic"'));
    expect(out.indexOf('id="bz-set-header"')).toBeGreaterThan(out.indexOf('id="bz-set-keys"'));
    const mobile = render({ mobile: true });
    expect(mobile).not.toContain('id="bz-set-keys"');
    expect(mobile).not.toContain('class="bzs-keys"');
  });

  it('三组组头图标各不相同，阅读页图标用开关滑杆图标', () => {
    const out = render();
    const iconOf = (id: string): string => foldOf(out, id).match(/bzs-foldico"><svg[^>]*>(.*?)<\/svg>/)?.[1] ?? '';
    expect(iconOf('header')).toContain('cx="15" cy="7"');
    expect(iconOf('ctl')).not.toBe(iconOf('header'));
    expect(iconOf('keys')).not.toBe(iconOf('header'));
  });

  it('导出与模板：导出目录、带想法、两套模板搬出标注组', () => {
    const out = render();
    const exp = foldOf(out, 'export');
    for (const m of ['data-act="pickexportdir"', 'data-k="exportComments"', 'data-act="setlinktpl"', 'data-act="setcopytpl"']) {
      expect(exp, m).toContain(m);
    }
    const marks = foldOf(out, 'marks');
    expect(marks).toContain('data-act="setpen"');
    expect(marks).not.toContain('pickexportdir');
    expect(marks).not.toContain('setlinktpl');
  });

  it('扫描页识别独立成组、排在 PDF 后面：识别方式与测试都在，不受 PDF 锁影响', () => {
    const out = render();
    const pdf = foldOf(out, 'pdf');
    const ocr = foldOf(out, 'ocr');
    expect(pdf).not.toContain('pdfOcrEngine');
    expect(ocr).toContain('data-k="pdfOcrEngine"');
    expect(ocr).toContain('data-act="ocrtest"');
    expect(ocr).not.toContain('data-act="unlock"');
    expect(ocr).not.toContain('data-act="pdftut"');
    expect(ocr).toContain('bzs-foldsum">AI 视觉</span>');
    expect(out.indexOf('id="bz-set-ocr"')).toBeGreaterThan(out.indexOf('id="bz-set-pdf"'));
    expect(out.indexOf('id="bz-set-manga"')).toBeGreaterThan(out.indexOf('id="bz-set-ocr"'));
  });

  it('数据组只留目录 / 备份 / 排查，摘要报数据目录末段', () => {
    const g = foldOf(render(), 'data');
    expect(g).toContain('data-act="pickimportdir"');
    expect(g).toContain('data-act="pickdatadir"');
    expect(g).not.toContain('data-act="pickexportdir"');
    expect(g).toMatch(/bzs-foldsum">[^<]+<\/span>/);
  });
});
