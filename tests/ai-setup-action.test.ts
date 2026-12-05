import { afterEach, describe, expect, it, vi } from 'vitest';
import { dispatchAction } from '../src/shell/actions';
import { setShellSource, type ShellSource } from '../src/shell/source';
import { DEFAULT_SHELL_STATE, getState, setState } from '../src/shell/state';

/* ============================================================
 * AI 卡 / 侧栏「去配置 AI」按钮（2026-12-05）
 *
 * 没配 AI 时，卡里那句提示旁边有一颗能点的按钮。点了要做两件事：
 * 先把卡收掉（不然设置页会被压在浮层下面），再落到设置页的 AI 组。
 * 手机上从侧栏点，还得把抽屉收起——不收就盖住半边设置页。
 * ============================================================ */

const { flags } = vi.hoisted(() => ({ flags: { mobile: false } }));
vi.mock('../src/core/mobile', () => ({
  isMobileEnv: () => flags.mobile,
  isMobileShell: () => flags.mobile,
}));

const openReaderAiSettings = vi.fn();

vi.mock('../src/shell/ai-guide', () => ({
  openAiGuide: vi.fn(),
  openReaderAiSettings: () => openReaderAiSettings(),
}));

afterEach(() => {
  setState({ ...DEFAULT_SHELL_STATE });
  setShellSource(null);
  openReaderAiSettings.mockReset();
  flags.mobile = false;
});

function el(): HTMLElement {
  return { dataset: {} } as unknown as HTMLElement;
}

function sidebarEl(): HTMLElement {
  return {
    dataset: {},
    closest: (sel: string) => (sel === '.bzs-shell.is-side' ? {} : null),
  } as unknown as HTMLElement;
}

function sourceWithSidebar(closeSidebar: () => void): void {
  setShellSource({ closeSidebar } as unknown as ShellSource);
}

describe('aisetup · 去配置 AI', () => {
  it('先收起 AI 卡，再打开设置页的 AI 组', () => {
    setState({
      ...DEFAULT_SHELL_STATE,
      overlay: { kind: 'ai', text: '这一段', mode: 'explain' },
    });

    dispatchAction('aisetup', el());

    expect(getState().overlay).toBeNull();
    expect(openReaderAiSettings).toHaveBeenCalledTimes(1);
  });

  it('手机上从侧栏点：顺手收起抽屉，别让抽屉盖住设置页', () => {
    const closeSidebar = vi.fn();
    sourceWithSidebar(closeSidebar);
    flags.mobile = true;

    dispatchAction('aisetup', sidebarEl());

    expect(closeSidebar).toHaveBeenCalledTimes(1);
    expect(openReaderAiSettings).toHaveBeenCalledTimes(1);
  });

  it('桌面上从侧栏点：抽屉不收，侧栏常驻是正常形态', () => {
    const closeSidebar = vi.fn();
    sourceWithSidebar(closeSidebar);

    dispatchAction('aisetup', sidebarEl());

    expect(closeSidebar).not.toHaveBeenCalled();
    expect(openReaderAiSettings).toHaveBeenCalledTimes(1);
  });
});
