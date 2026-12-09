import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDomStub } from './helpers/dom-stub';
import { settingsGroupScrollTop, scrollSettingsGroupTo } from '../src/shell/settings-scroll';
import {
  applySettingsFocus,
  requestSettingsFocus,
  takeSettingsFocus,
} from '../src/shell/settings-focus';

/* ============================================================
 * 设置页「滚到某一组」的落点与出口。
 *
 * 这个坑踩过两次（2026-12-05 AI 组、2026-12-09 bz review 组）：以前用
 * `scrollIntoView` 滚到那一组，浏览器会连带滚**外层壳层**（.bzs-shell 写着
 * overflow:hidden，但 hidden 只挡手动滚、不挡程序化滚动）。整个书架连页签
 * 一起被推出视口，屏幕只剩半截内容 + 下半屏空白（实测 shell.scrollTop 438）。
 *
 * 两层断言锁死：
 *   · settingsGroupScrollTop —— 只按设置页自己的滚动容器算落点，
 *     边界收在 0..(scrollHeight-clientHeight)；
 *   · scrollSettingsGroupTo / applySettingsFocus —— 真的只滚 .bzs-stubody，
 *     把被带歪的壳层复位；任何对 scrollIntoView 的调用都会让计数器亮起来。
 * ============================================================ */

type RectLike = { left: number; top: number; width: number; height: number };
type FakeEl = HTMLElement & {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  scrollTo(opts: { top?: number; behavior?: ScrollBehavior }): void;
  scrollIntoView(opts?: unknown): void;
};

function rect(top: number, height: number): RectLike {
  return { left: 0, top, width: 600, height };
}

describe('settingsGroupScrollTop', () => {
  const base = {
    targetTop: 700,
    containerTop: 100,
    scrollTop: 0,
    scrollHeight: 2000,
    clientHeight: 700,
  };

  it('目标在视口下方：把组头顶到容器顶部（留 8px 呼吸）', () => {
    expect(settingsGroupScrollTop(base)).toBe(592);
  });

  it('目标在视口上方：往回滚同样的差', () => {
    expect(settingsGroupScrollTop({ ...base, targetTop: 50, scrollTop: 600 })).toBe(542);
  });

  it('滚过头：收在最大滚动位置，不越界', () => {
    expect(settingsGroupScrollTop({ ...base, targetTop: 1900, scrollTop: 1200 })).toBe(1300);
  });

  it('内容不足一屏：不动（scrollTop 恒 0）', () => {
    expect(settingsGroupScrollTop({ ...base, scrollHeight: 600 })).toBe(0);
  });

  it('目标在容器顶部之上：负偏移收成 0', () => {
    expect(settingsGroupScrollTop({ ...base, targetTop: 90 })).toBe(0);
  });

  it('呼吸位可调', () => {
    expect(settingsGroupScrollTop({ ...base, pad: 0 })).toBe(600);
  });
});

describe('scrollSettingsGroupTo', () => {
  let uninstall: () => void;

  beforeEach(() => {
    uninstall = installDomStub();
  });

  afterEach(() => {
    uninstall();
  });

  /** 搭书架壳层：shell > stubody > target，并让 stubody 可滚 */
  function mount(): {
    shell: FakeEl;
    scroller: FakeEl;
    target: FakeEl;
    scrollTo: ReturnType<typeof vi.fn>;
    intoView: ReturnType<typeof vi.fn>;
  } {
    const shell = document.createElement('div') as FakeEl;
    shell.classList.add('bzs-shell');
    shell.scrollTop = 438;

    const scroller = document.createElement('div') as FakeEl;
    scroller.classList.add('bzs-stubody');
    Object.assign(scroller, { scrollTop: 0, scrollHeight: 2000, clientHeight: 700 });

    const target = document.createElement('div') as FakeEl;
    target.classList.add('bzs-setgrp');
    scroller.appendChild(target);
    shell.appendChild(scroller);
    document.body.appendChild(shell);

    scroller.getBoundingClientRect = () => rect(100, 700) as DOMRect;
    target.getBoundingClientRect = () => rect(700, 54) as DOMRect;

    const scrollTo = vi.fn((opts: { top?: number }) => {
      scroller.scrollTop = opts.top ?? 0;
    });
    scroller.scrollTo = scrollTo as unknown as FakeEl['scrollTo'];

    const intoView = vi.fn();
    target.scrollIntoView = intoView;

    return { shell, scroller, target, scrollTo, intoView };
  }

  it('只滚设置页自己的容器，并把被带歪的壳层复位', () => {
    const { shell, target, scrollTo, intoView } = mount();
    expect(scrollSettingsGroupTo(target)).toBe(592);

    expect(scrollTo).toHaveBeenCalledWith({ top: 592, behavior: 'smooth' });
    expect(shell.scrollTop).toBe(0);
    /* 复现断言：任何走 scrollIntoView 的实现都会连带滚壳层，这里不许出现 */
    expect(intoView).not.toHaveBeenCalled();
  });

  it('没有设置页滚动区时才退回 scrollIntoView（兜底路径）', () => {
    const orphan = document.createElement('div') as FakeEl;
    document.body.appendChild(orphan);
    orphan.getBoundingClientRect = () => rect(300, 54) as DOMRect;
    const intoView = vi.fn();
    orphan.scrollIntoView = intoView;

    expect(scrollSettingsGroupTo(orphan)).toBeNull();
    expect(intoView).toHaveBeenCalledWith({ block: 'start', behavior: 'smooth' });
  });
});

describe('applySettingsFocus', () => {
  let uninstall: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    uninstall = installDomStub();
  });

  afterEach(() => {
    uninstall();
    vi.useRealTimers();
  });

  function mountSettings(): { shell: FakeEl; scroller: FakeEl; scrollTo: ReturnType<typeof vi.fn>; intoView: ReturnType<typeof vi.fn> } {
    const shell = document.createElement('div') as FakeEl;
    shell.classList.add('bzs-shell');
    shell.scrollTop = 438;

    const scroller = document.createElement('div') as FakeEl;
    scroller.classList.add('bzs-stubody');
    Object.assign(scroller, { scrollTop: 0, scrollHeight: 2000, clientHeight: 700 });

    const target = document.createElement('div') as FakeEl;
    target.classList.add('bzs-setgrp');
    scroller.appendChild(target);
    shell.appendChild(scroller);
    document.body.appendChild(shell);

    scroller.getBoundingClientRect = () => rect(100, 700) as DOMRect;
    target.getBoundingClientRect = () => rect(700, 54) as DOMRect;

    const scrollTo = vi.fn((opts: { top?: number }) => {
      scroller.scrollTop = opts.top ?? 0;
    });
    scroller.scrollTo = scrollTo as unknown as FakeEl['scrollTo'];

    const intoView = vi.fn();
    target.scrollIntoView = intoView;

    (document as unknown as { querySelector: (s: string) => Element | null }).querySelector = (sel: string) =>
      sel.includes('#bz-set-review') ? target : null;

    return { shell, scroller, scrollTo, intoView };
  }

  it('滚到目标组，壳层复位，不走 scrollIntoView', () => {
    const { shell, scrollTo, intoView } = mountSettings();
    applySettingsFocus('review');

    expect(scrollTo).toHaveBeenCalledWith({ top: 592, behavior: 'smooth' });
    expect(shell.scrollTop).toBe(0);
    expect(intoView).not.toHaveBeenCalled();
  });

  it('120ms 的补滚也走同一条安全路径', () => {
    const { scrollTo, intoView } = mountSettings();
    applySettingsFocus('review');
    vi.advanceTimersByTime(200);

    expect(scrollTo).toHaveBeenCalledTimes(2);
    expect(intoView).not.toHaveBeenCalled();
  });

  it('找不到目标组：什么都不滚（不抛错）', () => {
    mountSettings();
    (document as unknown as { querySelector: (s: string) => Element | null }).querySelector = () => null;
    expect(() => applySettingsFocus('nope')).not.toThrow();
  });
});

describe('requestSettingsFocus / takeSettingsFocus', () => {
  it('只生效一次；空串当成「没有」', () => {
    requestSettingsFocus('review');
    expect(takeSettingsFocus()).toBe('review');
    expect(takeSettingsFocus()).toBeNull();

    requestSettingsFocus('   ');
    expect(takeSettingsFocus()).toBeNull();
  });
});
