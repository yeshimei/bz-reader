import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Platform } from 'obsidian';
import { installDomStub } from './helpers/dom-stub';
import { buildChapterCSS } from '../src/engine/theme';
import { DEFAULT_PREFS } from '../src/data/prefs';

/**
 * 2026-11-27 手机、2026-12-02 桌面双栏都出过「章首页之后每页上方一大片空白」：
 * h1 的 `column-span: all` 跨的是分页器横向溢出的所有列，每一列顶部都被标题
 * 高度占掉。根因与取舍写在 buildChapterCSS 里，这里只锁行为：任何端、任何
 * 栏数都不给标题加 column-span。
 */
let restore: () => void = () => undefined;
beforeAll(() => {
  restore = installDomStub();
});
afterAll(() => restore());

function cssFor(mobile: boolean, columns: number): string {
  Platform.isMobile = mobile;
  Platform.isDesktop = !mobile;
  try {
    return buildChapterCSS({ ...DEFAULT_PREFS, columns: columns as 1 | 2 });
  } finally {
    Platform.isMobile = false;
    Platform.isDesktop = true;
  }
}

/** 只取 h1 规则块，别让正文里其他合法跨栏（如整页图片）把断言带红。 */
function h1Rule(css: string): string {
  return /h1 \{[^}]*\}/.exec(css)?.[0] ?? '';
}

describe('h1 不跨栏', () => {
  it.each([
    ['手机双栏设置（竖屏实际单栏）', true, 2],
    ['桌面双栏', false, 2],
    ['手机单栏', true, 1],
    ['桌面单栏', false, 1],
  ])('%s 不给标题加 column-span', (_label, mobile, columns) => {
    expect(h1Rule(cssFor(mobile, columns))).not.toContain('column-span');
  });

  it('标题规则本身还在、仍然居中（不是把整条规则删了）', () => {
    const rule = h1Rule(cssFor(false, 2));
    expect(rule).toContain('text-align: center');
    expect(rule).toContain('font-size: 1.5em');
  });
});
