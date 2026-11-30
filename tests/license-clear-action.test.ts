/**
 * 设置页「注销」按钮（2026-12-01，与 bill / review 对齐）。
 *
 * 清码是危险动作：换码 / 退货 / 转手都要先把旧码拿掉，否则用户只能去手改
 * data.json。但清完立刻回到基础版，误触代价高——所以必须先过一张确认卡，
 * 确认后才真正调数据层，成功后提示并回到基础版界面。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const notices = vi.hoisted(() => [] as string[]);
vi.mock('../src/core/notice', () => ({
  notify: (text: string) => void notices.push(text),
}));

import { dispatchAction } from '../src/shell/actions';
import { DEFAULT_SHELL_STATE, getState, setState } from '../src/shell/state';
import { setShellSource, type ShellSource } from '../src/shell/source';
import { DEFAULT_SETTINGS } from '../src/data/settings';
import { makeApp, makeStore } from './helpers/plugin-harness';

afterEach(() => {
  setShellSource(null);
  setState({ ...DEFAULT_SHELL_STATE });
  notices.length = 0;
});

function el(dataset: Record<string, string> = {}): HTMLElement {
  return { dataset } as unknown as HTMLElement;
}

function installSource(clearLicense: () => boolean): void {
  setShellSource({
    app: makeApp(),
    repo: { all: () => [] },
    store: makeStore(),
    settings: () => ({ ...DEFAULT_SETTINGS }),
    clearLicense,
  } as unknown as ShellSource);
}

describe('授权组 · 注销', () => {
  it('点「注销」先弹确认卡，不直接清码', () => {
    const cleared = vi.fn(() => true);
    installSource(cleared);

    dispatchAction('clearlicense', el());

    expect(getState().overlay?.kind).toBe('clearlicense');
    expect(cleared).not.toHaveBeenCalled();
  });

  it('确认卡同时给取消与确认两个出口，确认钮走清码动作', async () => {
    const { overlayHtml } = await import('../src/shell/overlay');
    setState({ ...DEFAULT_SHELL_STATE, overlay: { kind: 'clearlicense' } });

    const html = overlayHtml();

    /* 只钉行为：两颗按钮，一颗关层一颗清码。文案归 i18n 管，不在这里抄一遍。 */
    expect(html).toContain('data-act="close"');
    expect(html).toContain('data-act="clearlicensedo"');
  });

  it('点确认才清码：调用数据层、提示、关层', () => {
    const cleared = vi.fn(() => true);
    installSource(cleared);

    dispatchAction('clearlicensedo', el());

    expect(cleared).toHaveBeenCalledOnce();
    expect(getState().overlay).toBeNull();
    expect(notices.some((n) => n.includes('已注销'))).toBe(true);
  });

  it('无码可清时不静默：关层并提示，确认卡不滞留', () => {
    const cleared = vi.fn(() => false);
    installSource(cleared);
    setState({ ...DEFAULT_SHELL_STATE, overlay: { kind: 'clearlicense' } });

    dispatchAction('clearlicensedo', el());

    expect(cleared).toHaveBeenCalledOnce();
    expect(getState().overlay).toBeNull();
    expect(notices.length).toBe(1);
  });

  it('取消不清码：只关层', () => {
    const cleared = vi.fn(() => true);
    installSource(cleared);
    setState({ ...DEFAULT_SHELL_STATE, overlay: { kind: 'clearlicense' } });

    dispatchAction('close', el());

    expect(cleared).not.toHaveBeenCalled();
    expect(getState().overlay).toBeNull();
  });
});
