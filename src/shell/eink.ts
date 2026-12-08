/* ============================================================
 * bz-reader · 墨水屏模式（shell/eink.ts）
 *
 * 2026-12-09：高级版设置里的一颗开关。它**不是第五套皮肤**——
 * 底色和字色仍跟随宿主明暗，只把颜色压成纯黑白、关掉全部动效 /
 * 阴影 / 模糊，并把封面与插图转灰。目的是少残影、少全屏重绘。
 *
 * 落点是 body 上的一个类名，而不是每个视图各自挂 `is-eink`：
 *   · 壳层（书架 / 阅读 / 统计 / 设置）都挂在 .bzs-shell 下；
 *   · 更新日志、支持作者、公告这些弹窗直接挂 body，不在壳层里；
 *   · body 类名一处控制全部，CSS 里用 `body.bzr-eink .bzs-…` 收口。
 *
 * 到期 / 卸载时这个类必须摘掉，否则宿主界面会被留在一层黑白滤镜里。
 * ============================================================ */

import { can } from '../data/entitlement';
import type { ReaderPrefs } from '../data/prefs';

export const EINK_BODY_CLASS = 'bzr-eink';

/** 当前是否真的该按墨水屏渲染：开关打开 **且** 高级版仍解锁 */
export function einkActive(prefs: Pick<ReaderPrefs, 'eink'> | null | undefined): boolean {
  return prefs?.eink === true && can('eink');
}

/** 把墨水屏类名同步到 body；传 false 即摘掉 */
export function applyEinkMode(on: boolean): void {
  if (typeof document === 'undefined') return;
  document.body?.classList.toggle(EINK_BODY_CLASS, on);
}
