import { describe, expect, it } from 'vitest';
import { shouldAutoMarkOnSelect, shouldAutoMarkRegion } from '../src/shell/auto-mark';
import { DEFAULT_PREFS, normalizePrefs } from '../src/data/prefs';

/* ============================================================
 * 选中自动划线（2026-11-29，QQ 群 fb-20261129-qqg-01）
 *
 * 「时间的朋友」要的是：选中一段字不用再点色点，自己就落一条线。
 * 作者定了口径——设置里给开关、默认关，**只在桌面端**：移动端选中之后
 * 还要拖两端手柄扩选，没有「松手」这个明确的终点，一落线就把扩选打断。
 *
 * 触发点是桌面鼠标松开（引擎的 pointerup 上报），这里只钉「该不该落」。
 * ============================================================ */

const BASE = {
  enabled: true,
  mobile: false,
  hasText: true,
  isRegion: false,
  alreadyMarked: false,
  overlayOpen: false,
};

describe('shouldAutoMarkOnSelect：文字划词，什么时候落这条线', () => {
  it('开关开着、桌面端、选中了有字的正文：落', () => {
    expect(shouldAutoMarkOnSelect(BASE)).toBe(true);
  });

  it('开关关着（默认）：一律不落，行为和现在一样', () => {
    expect(shouldAutoMarkOnSelect({ ...BASE, enabled: false })).toBe(false);
  });

  it('移动端：不落（没有这个功能）', () => {
    expect(shouldAutoMarkOnSelect({ ...BASE, mobile: true })).toBe(false);
  });

  it('PDF 框选矩形：不按文字这一档走（另有 shouldAutoMarkRegion）', () => {
    expect(shouldAutoMarkOnSelect({ ...BASE, hasText: false, isRegion: true })).toBe(false);
  });

  it('选中的是空白：不落，免得书里多一条空线', () => {
    expect(shouldAutoMarkOnSelect({ ...BASE, hasText: false })).toBe(false);
  });

  it('这段字已经有一条线：不落第二条（调用方复用原线）', () => {
    expect(shouldAutoMarkOnSelect({ ...BASE, alreadyMarked: true })).toBe(false);
  });

  it('想法 / 书摘 / AI 浮层开着：不落，先把用户眼前这件事让过去', () => {
    expect(shouldAutoMarkOnSelect({ ...BASE, overlayOpen: true })).toBe(false);
  });
});

describe('shouldAutoMarkRegion：PDF 框选（拖一块矩形）', () => {
  const REGION = { ...BASE, hasText: false, isRegion: true };

  it('桌面端拖完一块矩形松手：落', () => {
    expect(shouldAutoMarkRegion(REGION)).toBe(true);
  });

  it('移动端：不落（同上，没有这个功能）', () => {
    expect(shouldAutoMarkRegion({ ...REGION, mobile: true })).toBe(false);
  });

  it('开关关着：不落', () => {
    expect(shouldAutoMarkRegion({ ...REGION, enabled: false })).toBe(false);
  });

  it('不是矩形（普通文字选区）：不走这一档', () => {
    expect(shouldAutoMarkRegion({ ...REGION, isRegion: false, hasText: true })).toBe(false);
  });

  it('这块矩形已经标过：不叠第二条', () => {
    expect(shouldAutoMarkRegion({ ...REGION, alreadyMarked: true })).toBe(false);
  });
});

describe('prefs：选中自动划线默认关', () => {
  it('默认值里是关', () => {
    expect(DEFAULT_PREFS.autoMark).toBe(false);
  });

  it('老库没有这一项：归一化后是关，升级不改行为', () => {
    expect(normalizePrefs({}).autoMark).toBe(false);
    expect(normalizePrefs(undefined).autoMark).toBe(false);
  });

  it('用户显式打开：保留', () => {
    expect(normalizePrefs({ autoMark: true }).autoMark).toBe(true);
  });

  it('脏值（字符串 / 数字）当关，不让手改坏的 JSON 把开关带亮', () => {
    expect(normalizePrefs({ autoMark: 'true' }).autoMark).toBe(false);
    expect(normalizePrefs({ autoMark: 1 }).autoMark).toBe(false);
  });
});
