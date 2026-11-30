/**
 * 宿主悬停气泡（2026-11-30）：**全仓唯一调用 `setTooltip` 的地方**。
 *
 * 2026-11-17 起插件生成的 DOM 默认禁悬停气泡（见 `scripts/check-tooltip-attrs.mjs`）：
 * Obsidian 会把 aria-label / title / setTooltip 变成悬停小弹窗，用户嫌像
 * 「莫名其妙的小弹窗」。气泡只给作者点名的两类图标控件开：
 *   · 阅读页头栏那排图标（`view/header-tooltip.ts`，2026-11-24）；
 *   · 图标模式的划词工具条（`shell/toolbar-icons.ts`，2026-11-30）。
 * 其余纯图标控件仍走视觉隐藏文本（`.bzs-sr-only`）。
 *
 * 为什么单独一层：门禁按「文件 + 写法」放行 `setTooltip`，底层只留这一处，
 * 上层各自决定「挂哪些」；将来再加一处，改调用方而不是再开一个门禁口子。
 */
import { setTooltip } from 'obsidian';

/**
 * 给元素挂宿主气泡。
 *
 * 空文案直接跳过——给 Obsidian 送一个空气泡，指针移上去会闪一下空框，
 * 比没有更糟。出现时机交给宿主默认（不设延迟）；方向可由调用方点名：
 * 划词条让气泡向上，免得盖住刚选中的那段文字。
 */
export function attachHostTooltip(
  el: HTMLElement,
  text: string,
  placement?: 'top' | 'bottom' | 'left' | 'right',
  classes?: string[],
): void {
  const tip = (text ?? '').trim();
  if (!tip) return;
  const options: { placement?: 'top' | 'bottom' | 'left' | 'right'; classes?: string[] } = {};
  if (placement) options.placement = placement;
  if (classes?.length) options.classes = classes;
  setTooltip(el, tip, Object.keys(options).length ? options : undefined);
}
