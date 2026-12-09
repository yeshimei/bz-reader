/* ============================================================
 * bz-reader · 想法补全浮层的落点（shell/tag-menu-place.ts）
 *
 * 作者定的样子（2026-12-09）：候选就像 Obsidian / 系统的补全窗——贴在
 * 光标旁边，窄、矮，候选多了在窗里滚；下方放不下就翻到光标上方。
 *
 * 这里只做算术：overlay 用镜像量出光标的行坐标，剩下的全交给它。
 * 纯函数，node 里可直接测（overlay.ts 拖进 foliate 的 DOM 依赖，测不了）。
 * ============================================================ */

export interface TagMenuSpotInput {
  /** 光标左边缘的视口 x */
  caretX: number;
  /** 光标所在行的顶部视口 y */
  lineTop: number;
  /** 一行的高度（与输入框 line-height 一致） */
  lineHeight: number;
  /** 面板期望宽度 */
  width: number;
  /** 面板的自然高度（还没限高时量出来的） */
  height: number;
  viewWidth: number;
  viewHeight: number;
  /** 与光标行的间距，默认 6 */
  gap?: number;
  /** 离视口边缘的最小距离，默认 8 */
  edge?: number;
  /** 面板最高多少，默认 232 */
  maxHeight?: number;
  /** 下方少于这么多就考虑翻上，默认 110 */
  minBelow?: number;
}

export interface TagMenuSpot {
  left: number;
  top: number;
  maxHeight: number;
  up: boolean;
}

/**
 * 算面板该落在哪。
 *
 * · 左边缘对齐光标；右边放不下就向左让，只受视口限制（允许探出卡片）；
 * · 默认在光标行下方 `gap` 处；下方放不下（且上方更宽裕）就翻到光标上方；
 * · 不论上下，都给一个限高：候选再多也只在面板里滚，不会拉出屏幕。
 */
export function tagMenuSpot(p: TagMenuSpotInput): TagMenuSpot {
  const gap = p.gap ?? 6;
  const edge = p.edge ?? 8;
  const max = p.maxHeight ?? 232;
  const minBelow = p.minBelow ?? 110;

  const width = Math.max(120, Math.min(p.width, p.viewWidth - edge * 2));
  const left = Math.max(edge, Math.min(p.caretX, p.viewWidth - width - edge));

  const belowY = p.lineTop + p.lineHeight + gap;
  const below = p.viewHeight - belowY - edge;
  const above = p.lineTop - gap - edge;
  const want = Math.min(p.height, max);

  /* 下方连一屏「最小可用」都不到、且上方更宽裕时才翻上：
     光标贴着屏幕底时才翻，贴着顶时宁可在下方压矮滚。 */
  const up = below < Math.min(want, minBelow) && above > below;

  const space = Math.max(48, up ? above : below);
  const maxHeight = Math.min(max, space);
  const height = Math.min(p.height, maxHeight);
  const top = up ? Math.max(edge, p.lineTop - gap - height) : belowY;

  return { left, top, maxHeight, up };
}
