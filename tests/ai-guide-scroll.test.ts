import { describe, expect, it } from 'vitest';
import { settingsGroupScrollTop } from '../src/shell/ai-guide';

/**
 * 跳设置页 AI 组的滚动落点（2026-12-05）。
 *
 * 真机 bug：`scrollIntoView` 会把外层 `.bzs-shell` 一起滚，整页顶上去，
 * AI 组下面留一大片白。改成只滚 `.bzs-stubody` 后，落点由这个纯函数算：
 * 组头相对滚动区的位置 + 当前滚动量 - 8px 呼吸位，且不能为负。
 */
describe('settingsGroupScrollTop', () => {
  it('组在视口下方：落到组头再留 8px', () => {
    expect(settingsGroupScrollTop(500, 100, 0)).toBe(392);
  });

  it('组已经在视口上方：最多回到顶部，不出现负值', () => {
    expect(settingsGroupScrollTop(50, 100, 0)).toBe(0);
  });

  it('滚动区已有滚动量：在当前位置上叠加', () => {
    expect(settingsGroupScrollTop(500, 100, 120)).toBe(512);
  });

  it('呼吸位可调', () => {
    expect(settingsGroupScrollTop(500, 100, 0, 0)).toBe(400);
  });
});
