/* ============================================================
 * bz-reader · 空壳图标补画 + 图标模式气泡（shell/toolbar-icons.ts）
 *
 * `toolbarHtml` 与设置页的图标表都是纯字符串，画不出宿主图标
 * （那要 `setIcon` 和 DOM）。所以模板里只留一个空壳
 * `<span class="bzs-tbi" data-icon="lightbulb">`，渲染进页面之后再统一补画——
 * 图形、描边、主题跟随全部交给 Obsidian，本插件不自绘近似图形，
 * 也就不会出现「和旁边原生图标不是一个东西」。
 *
 * 两个空壳类：
 *   · `.bzs-tbi` —— 划词条按钮（阅读视图的 `showSelbar` 与浮层的 `paint` 调）；
 *   · `.bzs-hicon` —— 设置页「阅读页图标」每行标题前的那枚（书架面板 `render` 调）。
 *
 * 2026-11-30 起这一层还负责**图标模式的悬停气泡**：工具条模板在图标模式下给
 * 每颗按钮留了 `data-tip`（文案就是按钮的可读名字），补画完图标顺手交给
 * 宿主 `attachHostTooltip`。入口只有一个 `hydrateToolbarIcons`：
 * 划词条、浮层、设置页「划词工具条」预览都走它（设置页「阅读页图标」列表
 * 没有 `data-tip`，同一入口不会给它们挂气泡）。气泡本身两层约束：
 *   · 只有图标模式带 `data-tip`——文字模式按钮上已经有字，不挂（作者拍板）；
 *   · 手机不挂——没有悬停，点一下反而会闪出多余的一层（与头栏同口径）。
 *
 * 找不到图标名或宿主里没有这枚图标时，位置会空着——所以要保证
 * `TOOLBAR_ITEMS` 与 `header-actions` 里的图标名都是 lucide 的常用项
 * （测试会检查名字齐不齐）。
 * ============================================================ */
import { setIcon } from 'obsidian';
import { isMobileShell } from '../core/mobile';
import { attachHostTooltip } from '../core/ui/host-tooltip';

/** 所有「空壳图标」：两套模板共用一个补画入口，省得各写一遍遍历 */
const SLOT = '.bzs-tbi[data-icon], .bzs-hicon[data-icon]';

/** 图标模式按钮上的气泡文案（只有图标模式才有；文字模式模板不写这个属性） */
const TIP = '[data-tip]';

/** 挂过一次的标记：同一颗按钮重画时不再重复绑定 */
const TIP_DONE = 'data-tip-ready';

/**
 * 只补画空壳图标（内部用）。
 *
 * 用 Obsidian 的 `findAll`（`querySelectorAll` 在目录扫描里被判弃用，
 * 见 AGENTS.md 第 7 条）。
 */
function paintIcons(root: Element | DocumentFragment): void {
  for (const el of Array.from(root.findAll(SLOT))) {
    const name = el.getAttribute('data-icon') || '';
    if (!name) continue;
    setIcon(el, name);
  }
}

/** 补画图标 + 挂图标模式气泡：划词条、浮层与设置页的工具条预览都走这里 */
export function hydrateToolbarIcons(root: Element | DocumentFragment | null | undefined): void {
  if (!root) return;
  paintIcons(root);
  hydrateToolbarTips(root);
}

/**
 * 图标模式工具条的气泡：模板里只留数据，这里统一交给宿主。
 *
 * 手机不挂；已经挂过的跳过——浮层 / 设置页可能对同一个 root 连续补画两次
 * （元素没换、只是重走一遍），不挡的话同一颗按钮会绑两遍悬停监听。
 */
function hydrateToolbarTips(root: Element | DocumentFragment): void {
  if (isMobileShell()) return;
  for (const el of Array.from(root.findAll(TIP))) {
    if (el.hasAttribute(TIP_DONE)) continue;
    el.setAttribute(TIP_DONE, '1');
    /* 向上弹：工具条贴在选区上方，气泡在下方会正好压住刚选中的那段文字；
       加一个类把气泡抬到插件浮层（想法 / 书摘 / AI 卡）之上，不然被面板挡住。 */
    attachHostTooltip(el, el.getAttribute('data-tip') || '', 'top', ['bzs-toolbar-tip']);
  }
}
