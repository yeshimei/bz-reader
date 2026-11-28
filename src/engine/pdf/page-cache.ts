/* ============================================================
 * bz-reader · PDF 页面代理缓存淘汰（engine/pdf/page-cache.ts）
 *
 * pdf.js 的 PDFPageProxy 会缓存解析结果与图片；一本几百页的扫描书一路
 * 翻下去，不清理就是内存单调上涨。视图层只保留当前屏（含预加载）的
 * 页面对象，其余在滚出屏幕后 cleanup。
 *
 * 纯函数：order 是访问顺序（最久未用在前），keep 是当前屏不能动的页，
 * max 是允许保留的页数。返回要清理的页号。
 * ============================================================ */

export function pagesToEvict(
  order: readonly number[],
  keep: ReadonlySet<number>,
  max: number,
): number[] {
  const limit = Math.max(1, Math.floor(Number.isFinite(max) ? max : 1));
  const seen = new Set<number>();
  const unique: number[] = [];
  for (const page of order) {
    if (!Number.isFinite(page) || seen.has(page)) continue;
    seen.add(page);
    unique.push(page);
  }
  let remaining = unique.length;
  const out: number[] = [];
  for (const page of unique) {
    if (remaining <= limit) break;
    if (keep.has(page)) continue;
    out.push(page);
    remaining -= 1;
  }
  return out;
}

/**
 * 视图层 `trim()` 的保留集合：`current` 前后各 `preload` 页，加上**屏上的页**。
 *
 * 为什么不能只按 `current` 算：`current` 是「视口 40% 处那一行」的估计值，
 * 双页并排时一行两页、排版刚变（缩放 / 换双页 / 分栏拖动）时它还会落后几行。
 * 只按它算，屏上那页就成了「远端页」，`release()` 一把清掉画布——真机上
 * 表现就是「翻着翻着左边那页突然变白」（2026-11-29 漫画 198MB 那本）。
 *
 * `rendered` 只用来决定哪些页有资格进 keep：没画过的页不该占位。
 */
export function keepForTrim(
  current: number,
  preload: number,
  rendered: Iterable<number>,
  isOnScreen: (page: number) => boolean,
): Set<number> {
  const span = Math.max(0, Math.floor(Number.isFinite(preload) ? preload : 0));
  const base = Math.max(1, Math.floor(Number.isFinite(current) ? current : 1));
  const keep = new Set<number>();
  for (let page = base - span; page <= base + span; page += 1) {
    if (page >= 1) keep.add(page);
  }
  for (const page of rendered) {
    if (!keep.has(page) && isOnScreen(page)) keep.add(page);
  }
  return keep;
}
