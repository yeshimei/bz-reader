import { afterEach, describe, expect, it, vi } from 'vitest';
import { dispatchAction } from '../src/shell/actions';
import { DEFAULT_SHELL_STATE, setState } from '../src/shell/state';
import { setShellSource, type ShellSource } from '../src/shell/source';
import { GROUP_ID, REPO_URL } from '../src/data/entitlement';
import { AI_TUTORIAL_URL, VIDEO_TUTORIAL_URL, VIDEO_TUTORIAL_URL_EN, VIDEO_TUTORIAL_URL_TW } from '../src/core/links';
import { setLocale } from '../src/i18n';

/* notify 走 Obsidian 的 Notice，node 里拿不到弹出来的那条；
   换成收集器，验「说了什么」而不是「弹了几次」。 */
const notices = vi.hoisted(() => [] as string[]);
vi.mock('../src/core/notice', () => ({
  notify: (text: string) => void notices.push(text),
}));

/* 支持作者弹窗要碰 DOM：这条测试只关心「点一下有没有把它叫起来」，
   弹窗自己的挂载与收口在 tests/support-dialog.test.ts 里测。 */
const supportOpened = vi.hoisted(() => ({ count: 0 }));
vi.mock('../src/shell/support-dialog', () => ({
  openSupportDialog: () => {
    supportOpened.count += 1;
    return { close: () => undefined };
  },
}));

afterEach(() => {
  setShellSource(null);
  setState({ ...DEFAULT_SHELL_STATE });
  /* 语言是模块级单例，别把这一文件的切换漏给别的测试 */
  setLocale('zh');
  notices.length = 0;
  supportOpened.count = 0;
  vi.unstubAllGlobals();
});

function el(): HTMLElement {
  return { dataset: {} } as unknown as HTMLElement;
}

function stubClipboard(): string[] {
  const writes: string[] = [];
  vi.stubGlobal('navigator', {
    clipboard: { writeText: async (text: string) => void writes.push(text) },
  });
  return writes;
}

describe('关于组 · GitHub', () => {
  it('点一下在新窗口打开仓库，带 noopener', () => {
    const open = vi.fn();
    vi.stubGlobal('window', { open });

    dispatchAction('aboutgithub', el());

    expect(open).toHaveBeenCalledWith(REPO_URL, '_blank', 'noopener,noreferrer');
  });
});

describe('关于组 · 视频教程', () => {
  /* 设置页关于条是推荐向的那期，README 顶部跟它共用一条；侧栏 AI
     页签讲的是索引怎么建，看的是另一期。两条各指各的，不再共用一个
     常量——共用就会「换个视频顺带改掉另一处」。

     2026-12-01 起地址还按界面语言分：只有简体中文去 B 站，其余语言一律
     去 YouTube 合集（繁体中文走中文合集，其他语言走英文合集）。 */
  it('简体中文：B 站推荐向那期，带 noopener', () => {
    setLocale('zh');
    const open = vi.fn();
    vi.stubGlobal('window', { open });

    dispatchAction('aboutvideo', el());

    expect(open).toHaveBeenCalledWith(VIDEO_TUTORIAL_URL, '_blank', 'noopener,noreferrer');
  });

  it('繁體中文：YouTube 中文合集', () => {
    setLocale('zh-TW');
    const open = vi.fn();
    vi.stubGlobal('window', { open });

    dispatchAction('aboutvideo', el());

    expect(open).toHaveBeenCalledWith(VIDEO_TUTORIAL_URL_TW, '_blank', 'noopener,noreferrer');
  });

  it('其他语言：YouTube 英文合集', () => {
    setLocale('en');
    const open = vi.fn();
    vi.stubGlobal('window', { open });

    dispatchAction('aboutvideo', el());

    expect(open).toHaveBeenCalledWith(VIDEO_TUTORIAL_URL_EN, '_blank', 'noopener,noreferrer');
  });

  it('三个去处互不相同，别把两条合集写成一条', () => {
    const urls = [VIDEO_TUTORIAL_URL, VIDEO_TUTORIAL_URL_TW, VIDEO_TUTORIAL_URL_EN];
    expect(new Set(urls).size).toBe(3);
  });

  it('侧栏 AI 页签的「观看视频教程」指向 AI 知识库那期', () => {
    const open = vi.fn();
    vi.stubGlobal('window', { open });

    dispatchAction('aitutorial', el());

    expect(open).toHaveBeenCalledWith(AI_TUTORIAL_URL, '_blank', 'noopener,noreferrer');
  });

  it('两处地址不是同一条：换视频不该顺带改掉另一处', () => {
    expect(AI_TUTORIAL_URL).not.toBe(VIDEO_TUTORIAL_URL);
  });
});

describe('关于组 · 交流群', () => {
  /* 群号是唯一不会失效的入口：qm.qq.com 的短链实测 404，短码也是另一套。
     所以复制出去的必须是群号本身。 */
  it('复制的是群号本身，不是短链', async () => {
    const writes = stubClipboard();

    dispatchAction('copygroup', el());

    await vi.waitFor(() => expect(writes).toEqual([GROUP_ID]));
    expect(notices.join('')).toContain(GROUP_ID);
  });
});

describe('关于组 · 更新日志', () => {
  /* 走的是插件的「回看」入口，不是升级后自动弹那条带记账的路：
     同一份弹窗，记账与否是两件事。 */
  it('点一下调 openChangelog', () => {
    const openChangelog = vi.fn();
    setShellSource({ openChangelog } as unknown as ShellSource);

    dispatchAction('changelog', el());

    expect(openChangelog).toHaveBeenCalledTimes(1);
  });
});

describe('关于组 · 支持作者', () => {
  /* 打赏与激活码是两条线：基础版用户也能支持作者。
     所以这里不设 requireCap 门禁——有这个门禁，没买码的人点了会弹解锁说明。 */
  it('点一下打开赞赏弹窗（不看激活状态）', () => {
    dispatchAction('support', el());

    expect(supportOpened.count).toBe(1);
  });
});
