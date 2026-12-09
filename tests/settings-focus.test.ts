import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDomStub } from './helpers/dom-stub';
import {
  applySettingsFocus,
  groupScrollTop,
  requestSettingsFocus,
  takeSettingsFocus,
} from '../src/shell/settings-focus';

/* ============================================================
 * 「加入复习 → 跳设置页 → 滚到 bz review 组」的落点。
 *
 * 2026-12-09 真机复现的 bug：以前用 scrollIntoView 滚到那一组，浏览器会
 * 连带滚**外层壳层**（.bzs-shell 写着 overflow:hidden，但 hidden 只挡手动
 * 滚、不挡程序化滚动）。整个书架连页签一起被推出视口，屏幕只剩半截内容 +
 * 下半屏空白（实测 shell.scrollTop = 438）。
 *
 * 这两层断言就锁死这件事：
 *   · groupScrollTop —— 只按「设置页自己的滚动容器」算落点，边界收在
 *     0..(scrollHeight-clientHeight) 里；
 *   · applySettingsFocus —— 真的只滚 .bzs-stubody，且把被带歪的壳层
 *     复位到 0；任何对 scrollIntoView 的调用都会让目标元素上的计数器亮起来。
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

describe('groupScrollTop', () => {
  it('目标在视口下方：把组头顶到容器顶部（留 8px 呼吸）', () => {
    expect(
      groupScrollTop({ containerTop: 100, targetTop: 700, scrollTop: 0, scrollHeight: 2000, clientHeight: 700 }),
    ).toBe(592);
  });

  it('目标在视口上方：往回滚同样的差', () => {
    expect(
      groupScrollTop({ containerTop: 100, targetTop: 50, scrollTop: 600, scrollHeight: 2000, clientHeight: 700 }),
    ).toBe(542);
  });

  it('滚过头：收在最大滚动位置，不越界', () => {
    expect(
      groupScrollTop({ containerTop: 100, targetTop: 1900, scrollTop: 1200, scrollHeight: 2000, clientHeight: 700 }),
    ).toBe(1300);
  });

  it('内容不足一屏：不动（scrollTop 恒 0）', () => {
    expect(
      groupScrollTop({ containerTop: 100, targetTop: 400, scrollTop: 0, scrollHeight: 600, clientHeight: 700 }),
    ).toBe(0);
  });

  it('目标在容器顶部之上：负偏移收成 0', () => {
    expect(
      groupScrollTop({ containerTop: 100, targetTop: 90, scrollTop: 0, scrollHeight: 2000, clientHeight: 700 }),
    ).toBe(0);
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

  /** 搭一个书架壳层：shell > stubody > #bz-set-review，并接管 document.querySelector */
  function mountSettings(): {
    shell: FakeEl;
    body: FakeEl;
    target: FakeEl;
    scrollTo: ReturnType<typeof vi.fn>;
    intoView: ReturnType<typeof vi.fn>;
  } {
    const shell = document.createElement('div') as FakeEl;
    shell.classList.add('bzs-shell');
    shell.scrollTop = 438;

    const body = document.createElement('div') as FakeEl;
    body.classList.add('bzs-stubody');
    Object.assign(body, { scrollTop: 0, scrollHeight: 2000, clientHeight: 700 });

    const target = document.createElement('div') as FakeEl;
    target.classList.add('bzs-setgrp');
    body.appendChild(target);
    shell.appendChild(body);
    document.body.appendChild(shell);

    body.getBoundingClientRect = () => rect(100, 700) as DOMRect;
    target.getBoundingClientRect = () => rect(700, 54) as DOMRect;

    const scrollTo = vi.fn((opts: { top?: number }) => {
      body.scrollTop = opts.top ?? 0;
    });
    body.scrollTo = scrollTo as unknown as FakeEl['scrollTo'];

    const intoView = vi.fn();
    target.scrollIntoView = intoView;

    (document as unknown as { querySelector: (s: string) => Element | null }).querySelector = (sel: string) =>
      sel.includes('#bz-set-review') ? target : null;

    return { shell, body, target, scrollTo, intoView };
  }

  it('只滚设置页自己的容器，并把被带歪的壳层复位', () => {
    const { shell, scrollTo, intoView } = mountSettings();
    applySettingsFocus('review');

    expect(scrollTo).toHaveBeenCalledWith({ top: 592, behavior: 'smooth' });
    expect(shell.scrollTop).toBe(0);
    /* 复现断言：任何走 scrollIntoView 的实现都会连带滚壳层，这里不许出现 */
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
