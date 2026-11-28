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
