import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_SHELL_STATE, closeOrBackTo, getState, overlayKey, setState } from '../src/shell/state';

/* ── 编辑弹层的壳层状态（2026-11-30 review R12/R17） ──
 * 两条都是「不进渲染键就看不到、不抽出口就会各处漏」的壳层逻辑：
 *   R12：点遮罩/Esc 有未保存修改时先亮提示，metaConfirm 必须进 overlayKey；
 *   R17：从详情进编辑，关掉后回详情——保存 / 取消 / 遮罩 / Esc 共用一条出口。 */

afterEach(() => {
  setState({ ...DEFAULT_SHELL_STATE });
});

describe('编辑弹层的渲染键（R12）', () => {
  it('metaConfirm 进 overlayKey：提示条亮起才会重画', () => {
    const base = { kind: 'editmeta' as const, bookId: 'a' };
    expect(overlayKey(base)).not.toBe(overlayKey({ ...base, metaConfirm: true }));
  });
});

describe('closeOrBackTo（R17）', () => {
  it('从详情进编辑：关掉后回详情', () => {
    setState({
      ...DEFAULT_SHELL_STATE,
      overlay: { kind: 'editmeta', bookId: 'a', back: { kind: 'detail', bookId: 'a' } },
    });
    closeOrBackTo(getState().overlay);
    expect(getState().overlay?.kind).toBe('detail');
    expect(getState().overlay?.bookId).toBe('a');
  });

  it('没有返回目标（书卡右键进来）：直接关', () => {
    setState({ ...DEFAULT_SHELL_STATE, overlay: { kind: 'editmeta', bookId: 'a' } });
    closeOrBackTo(getState().overlay);
    expect(getState().overlay).toBeNull();
  });

  it('不是编辑弹层：照常关', () => {
    setState({ ...DEFAULT_SHELL_STATE, overlay: { kind: 'detail', bookId: 'a' } });
    closeOrBackTo(getState().overlay);
    expect(getState().overlay).toBeNull();
  });
});
