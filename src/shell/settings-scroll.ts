/* ============================================================
 * bz-reader · 设置页「滚到某一组」的唯一出口（shell/settings-scroll.ts）
 *
 * 同一个坑踩过两次：2026-12-05 的 AI 引导、2026-12-09 的「加入复习」。
 * 两处都用了 `scrollIntoView`——浏览器会连带滚**所有可滚动祖先**，包括外层
 * `.bzs-shell`。它写着 `overflow: hidden`，但 hidden 只挡手动滚、挡不住
 * 程序化滚动；结果整个书架连页签一起被推出视口，屏幕只剩半截内容 + 下半屏
 * 空白（真机实测 shell.scrollTop 被滚了 438px）。
 *
 * 为什么抽出来：AI 引导、加入复习跳设置页、bz 功能卡回本组三处都要
 * 「滚到某一组」，各写一份就会第三次犯同一个 bug。只按设置页自己的滚动区
 * （`.bzs-stubody`）算落点，外层壳层每次顺手复位。
 * ============================================================ */

/** 组头在设置页滚动区里的目标 scrollTop（纯函数，便于单测） */
export function settingsGroupScrollTop(input: {
  /** 目标组头的视口坐标 */
  targetTop: number;
  /** 滚动区（.bzs-stubody）的视口坐标 */
  containerTop: number;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  /** 落到组头上方时留的呼吸位（默认 8px） */
  pad?: number;
}): number {
  const pad = input.pad ?? 8;
  const max = Math.max(0, input.scrollHeight - input.clientHeight);
  const want = input.scrollTop + (input.targetTop - input.containerTop) - pad;
  /* 收在 0..最大滚动量：目标比内容还靠下时停在底部，不设一个浏览器要回弹的值 */
  return Math.max(0, Math.min(Math.round(want), max));
}

/**
 * 把设置页滚到某个组，返回落点（找不到滚动区时返回 null）。
 *
 * 只动 `.bzs-stubody`；外层 `.bzs-shell` 先复位——正常路径上它本来就没
 * 滚动量，这一步是替旧路径（scrollIntoView）留下的位置兜底。
 */
export function scrollSettingsGroupTo(el: HTMLElement): number | null {
  const shell = el.closest<HTMLElement>('.bzs-shell');
  if (shell && shell.scrollTop !== 0) shell.scrollTop = 0;
  const scroller = el.closest<HTMLElement>('.bzs-stubody');
  if (!scroller) {
    /* 设置页以外的地方（理论上没有）：退回浏览器默认，至少能看见目标 */
    el.scrollIntoView({ block: 'start', behavior: 'smooth' });
    return null;
  }
  const box = scroller.getBoundingClientRect();
  const top = settingsGroupScrollTop({
    targetTop: el.getBoundingClientRect().top,
    containerTop: box.top,
    scrollTop: scroller.scrollTop,
    scrollHeight: scroller.scrollHeight,
    clientHeight: scroller.clientHeight,
  });
  scroller.scrollTo({ top, behavior: 'smooth' });
  return top;
}
