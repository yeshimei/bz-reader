/**
 * bz-reader · 设置页工具条的拖动排序（shell/toolbar-drag.ts）
 *
 * 设置页是纯字符串渲染，预览条里的按钮只有 `data-act="selidea"` 这类
 * 动作名，没有现成的 `data-k`。这个模块在挂上 DOM 之后补两件事：
 *   1. 给预览条里的业务按钮加 `draggable` 与 `data-k`（拖动排序要认动作名）；
 *   2. 手机端整个跳过——长按拖动会跟设置页滚动打架，排序只留上下箭头。
 *
 * 拖拽事件本身由 `ShelfPanel` 的委托监听处理（那层 root 每次重绘都重建，
 * 监听只能挂在稳定的宿主上）。
 */
import { isMobileShell } from '../core/mobile';
import { SELECTION_ACTS } from './text-toolbar';

/** data-act → 动作名（只认划词那套 sel*，预览条就是用这套画出来的） */
const ACT_OF: Record<string, string> = {};
for (const [act, dataAct] of Object.entries(SELECTION_ACTS)) {
  if (dataAct) ACT_OF[dataAct] = act;
}

export function hydrateToolbarDrag(root: HTMLElement): void {
  if (isMobileShell()) return;
  const bar = root.querySelector<HTMLElement>('[data-role="tbprev"] .bzs-tb');
  if (!bar) return;
  /* 主 realm 的 DOM：用 Obsidian 的 findAll（目录扫描把 querySelectorAll 判成弃用） */
  bar.findAll('button[data-act]').forEach((btn) => {
    const act = ACT_OF[btn.dataset.act ?? ''];
    if (!act || act === 'dot') return;
    btn.draggable = true;
    btn.dataset.k = act;
    btn.addClass('bzs-tbdrag');
  });
}
