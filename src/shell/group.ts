/* ============================================================
 * bz-reader · 交流群（shell/group.ts）
 *
 * 只做一件事：把群号放到按钮上，点一下复制。
 *
 * 为什么不用链接：`https://qm.qq.com/q/bzreader` 实测 404，
 * `qm.qq.com/q/<群号>` 也不是群号——短码是另一套东西。群里改版、
 * 换短码时链接又会失效，而群号本身不会再变。复制 + 去 QQ 搜索
 * 是唯一不依赖第三方链接格式的路。
 * ============================================================ */

import { notify } from '../core/notice';
import { t, isChineseUI } from '../i18n';
import { currentQqGroupNumber } from '../data/bzr-data';

/**
 * 解锁弹层里的群按钮。
 *
 * 2026-11-22 起文案在群号后加进群理由（2026-12-28 改为「进群领优惠」）：
 * 试用不在插件里发（`TRIAL_ACTIVE` 仍为 false），由管理员在群里人工给码，
 * 所以这几个字是进群理由而不是功能承诺。动作与设置页「关于」条那颗共用（`copygroup`），
 * 两处点下去说同一句话。
 */
export function groupButtonHtml(): string {
  /* 非简体中文没有 QQ 生态：海外用户没 QQ，繁体人群也不常用；
     这颗「进群领优惠」对他们既看不懂也用不了，整颗收掉。 */
  return isChineseUI()
    ? `<button class="bzs-btn" data-act="copygroup">${t('unlock.group', { id: currentQqGroupNumber() })}</button>`
    : '';
}

/**
 * 点一下复制群号。
 *
 * 解锁弹层与设置页关于条都走这里：两个入口的目的地相同（去 QQ 搜群号），
 * 就该只有一套话术。
 */
/**
 * 复制指定群号（授权服务下发的封禁公告等外部入口复用同一套话术）。
 */
export async function copyGroupNumber(id: string): Promise<void> {
  const clean = String(id || '').replace(/\D/g, '');
  if (!clean) return;
  try {
    await navigator.clipboard.writeText(clean);
    notify(t('notice.group.plainOk', { id: clean }));
  } catch {
    notify(t('notice.group.plainFail', { id: clean }), 'error');
  }
}

export async function copyGroupId(): Promise<void> {
  return copyGroupNumber(currentQqGroupNumber());
}
