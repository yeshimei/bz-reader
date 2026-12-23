/* ============================================================
 * bz-reader · 点一下就落线（shell/auto-mark.ts）
 *
 * 划词条上的「双链」：点下去，这段文字就立刻在书里标出来，再复制链接。
 * 「存为名词 / 存为段落」不在这一档（2026-12-23）：它们要先进 bz 录入框，
 * 只有用户点了保存、写入成功，才在书里落线并挂上知识盒链接；取消录入
 * 不留任何划线（落线在 actions.ts 的 knowledgeEntry 保存回调里）。
 *
 * 判据单独放这里，和 shell/selection-end.ts 的「点完收不收选区」并列：
 * 一个管「留什么」，一个管「收什么」。
 *
 * 2026-11-29 又添一档「选中自动划线」（QQ 群 fb-20261129-qqg-02）：
 * 设置里打开后，桌面端鼠标拖选、松手的那一刻就落线，工具条同时弹出。
 * **只在桌面端**——移动端选中后要拖两端手柄扩选，没有「松手」这个
 * 明确的终点，一落线就打断扩选（2026-11-03 的「选中即划」就栽在这里）。
 * ============================================================ */

const AUTO_MARK_ACTS: ReadonlySet<string> = new Set(['selbilink']);

/** 这个动作点完要不要先把这段文字落成一条划线 */
export function autoMarks(act: string | null | undefined): boolean {
  return !!act && AUTO_MARK_ACTS.has(act);
}

/* ───────────────────────── 选中自动划线 ───────────────────────── */

/**
 * 松手落线前的六道闸（全部满足才落）。
 *
 * 为什么每一道都要：
 *   · `enabled`——默认关，老库升级后行为一字不变；
 *   · `mobile`——移动端不提供这个功能：选中之后还要拖两端手柄扩选，
 *     没有「松手」这个终点，一落线就把扩选打断；
 *   · `hasText`——空白不落，别在书里留一条看不见的线；
 *   · `isRegion`——PDF 框选是拖一块矩形，单独一档（见下），不按文字走；
 *   · `alreadyMarked`——这段字已经有线就复用它，不叠第二条；
 *   · `overlayOpen`——想法 / 书摘 / AI 面板开着时，用户正对着这段字做别的事，
 *     这时候落线会把面板底下的选区顶掉。
 */
export interface AutoMarkGate {
  enabled: boolean;
  mobile: boolean;
  hasText: boolean;
  isRegion: boolean;
  alreadyMarked: boolean;
  overlayOpen: boolean;
}

export function shouldAutoMarkOnSelect(g: AutoMarkGate): boolean {
  if (!g.enabled) return false;
  if (g.mobile) return false;
  if (g.isRegion) return false;
  if (!g.hasText) return false;
  if (g.alreadyMarked) return false;
  if (g.overlayOpen) return false;
  return true;
}

/**
 * PDF 框选（拖一块矩形、没有文字）单独一档。
 *
 * 和文字划词分开判：框选本来就只能用鼠标拖，松手即结束，不存在移动端
 * 扩选的问题；但「选中的是空白 + 没有矩形」仍不落。
 */
export function shouldAutoMarkRegion(g: AutoMarkGate): boolean {
  if (!g.enabled) return false;
  if (g.mobile) return false;
  if (!g.isRegion) return false;
  if (g.alreadyMarked) return false;
  if (g.overlayOpen) return false;
  return true;
}
