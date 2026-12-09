/* ============================================================
 * bz-reader · 确认弹窗外壳（src/shell/render/confirm-card.ts）
 *
 * 壳层弹层（书架 / 朗读 / 标注 / AI）仍然走 state.overlay → paint() 那一套，
 * 这样动作分发、ESC、焦点圈闭都不用改；只把「卡片里长什么样」换成共用版式。
 *
 * 这里只做一件事：把遮罩的档位算对，再把卡片的类补齐。遮罩类必须同时落在
 * 遮罩与卡片上（贴底 / 居中要改的是遮罩的对齐方式，CSS 没法从子元素反选父
 * 元素），所以沿用 modal-shell 的纯函数，别在这里另写一套判据。
 * ============================================================ */
import { confirmHtml, type ConfirmSpec } from '../../core/ui/confirm';
import { isCenterClass, isDrawerClass, scrimClasses } from './modal-shell';

/** 只转义这五个字符（读屏用的隐藏标题） */
function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface ConfirmCardOpts {
  /** 附加到卡片的类（is-center / is-drawer 仍然有效） */
  cls?: string;
  /** 遮罩类（手机划线删除用 bzs-text-scrim） */
  mask?: string;
}

/**
 * 壳层确认卡：遮罩 + `.bzs-modal.bzr-cf-host` + 共用版式。
 *
 * `.bzs-modal` 必须留着：彻底删除的动作按它找输入框（`closest('.bzs-modal')`），
 * 少了这个类，输对书名也删不掉，而且不报错——最难查的那种。
 */
export function confirmCardHtml(spec: ConfirmSpec, opts: ConfirmCardOpts = {}): string {
  const cls = opts.cls ?? '';
  const withInput = !!spec.field || /<(input|textarea)\b/i.test(spec.extra ?? '');
  const drawer = isDrawerClass(cls);
  const center = isCenterClass(cls);
  const scrim = scrimClasses(opts.mask ?? '', withInput, drawer, center);
  const width = spec.width === 480 ? 'is-w480' : spec.width === 560 ? 'is-w560' : 'is-w520';
  const grip = drawer ? '<span class="bzs-sheet-grip" aria-hidden="true"></span>' : '';
  return `<div class="${scrim}" data-role="scrim"><div class="bzs-modal bzr-cf-host ${width} ${cls}" role="dialog" aria-modal="true"><span class="bzs-sr-only">${esc(
    spec.title,
  )}</span>${grip}${confirmHtml(spec)}</div></div>`;
}
