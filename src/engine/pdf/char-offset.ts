/* ============================================================
 * bz-reader · PDF 文字层的字符偏移（engine/pdf/char-offset.ts）
 *
 * 划线的定位串存的是「这一页第几个字到第几个字」。落线时选区的两个端点
 * 各是一个 (容器节点, 偏移) 对，浏览器给的有两种形状：
 *
 *   · 文本节点：偏移是字在该节点里的下标；
 *   · 元素节点：偏移是**子节点下标**——拖到行尾空白、`<br>`、两个 span
 *     之间、或者干脆落在文字层本身时，Range 端点就是这样。
 *
 * 以前只认第一种：端点一旦是元素，累计会一路走到层尾，再加一个下标，
 * locator 的终点直接溢出到页尾。划线当时靠内存里的精确矩形画，看着是
 * 对的；退出重进只能按 locator 回放，于是高亮从起点一直铺到页脚——脚注
 * 和页码都被涂黄（fb-20261129-qqg-01）。
 *
 * 这里把两种端点统一折算成整层字符偏移；回放那边再用 `sameText` 拿原文
 * 核一遍，旧版本存坏的数据也能自己修回来。
 * ============================================================ */

const TEXT_NODE = 3;

function isTextNode(node: Node): boolean {
  return node.nodeType === TEXT_NODE;
}

/** 节点里的字数：文本节点是自身长度，元素是后代文本拼起来的长度（`<br>` 算 0） */
function nodeLength(node: Node): number {
  return node.textContent?.length ?? 0;
}

/**
 * 把 Range 端点折算成「整层字符偏移」。
 *
 * `root` 是这一页的 `.textLayer`，`container` 必须落在它里面；跑到层外
 * （选区拖到页面外、跨页）返回 null，调用方据此放弃这次划线，宁可不存也
 * 不存一个偏到页尾的区间。
 */
export function endpointToCharOffset(root: Node, container: Node, offset: number): number | null {
  let inside = false;
  for (let probe: Node | null = container; probe; probe = probe.parentNode) {
    if (probe === root) {
      inside = true;
      break;
    }
  }
  if (!inside) return null;

  /* container 之前的所有文本长度：从 container 往上爬，每层把「排在它前面
     的兄弟」的字数加起来。不用 previousSibling，是为了迷你 DOM 桩也能跑。 */
  let total = 0;
  for (let cur: Node | null = container; cur && cur !== root; cur = cur.parentNode) {
    const parent: ParentNode | null = cur.parentNode;
    if (!parent) return null;
    const kids: NodeListOf<ChildNode> = parent.childNodes;
    for (let i = 0; i < kids.length; i += 1) {
      if (kids[i] === cur) break;
      total += nodeLength(kids[i]);
    }
  }

  const want = Number.isFinite(offset) ? Math.max(0, Math.floor(offset)) : 0;
  if (isTextNode(container)) {
    /* 文本节点：下标超长就夹到节点末尾，绝不外溢 */
    return total + Math.min(want, (container as Text).data?.length ?? 0);
  }
  /* 元素节点：want 是子节点下标，只累计它前面那几个子节点的字 */
  const kids = container.childNodes;
  const upto = Math.min(want, kids.length);
  for (let i = 0; i < upto; i += 1) total += nodeLength(kids[i]);
  return total;
}

/** 层内 [start, end) 的文字；口径与 `endpointToCharOffset` 的累计一致 */
export function textAtOffset(root: Node, start: number, end: number): string {
  const all = root.textContent ?? '';
  const from = Math.max(0, Math.floor(Number.isFinite(start) ? start : 0));
  const to = Math.max(from, Math.floor(Number.isFinite(end) ? end : from));
  return all.slice(from, to);
}

/**
 * 两段文字是否同一句（忽略空白差异）。
 *
 * pdf.js 的文字层会在词间插空格，老数据的 `text` 可能是紧排的原文；空白的
 * 有无不改变「这是哪一句」的判断。
 */
export function sameText(left: string, right: string): boolean {
  const strip = (s: string): string => s.replace(/\s+/g, '');
  return strip(left) === strip(right);
}

/**
 * 在整层文字里找原文，同页出现多处时取离 `near` 最近的那处。
 *
 * 旧版落线存坏的偏移（终点溢出到页尾）要靠原文找回位置。只取第一处的话，
 * 同一页里重复的句子会把标注整体挪到更靠前的位置——按原来的起点偏移
 * 就近取，才是用户当时划的那一句。
 */
export function findQuoteAt(haystack: string, needle: string, near = 0): number {
  if (!needle) return -1;
  const target = Number.isFinite(near) ? Math.max(0, Math.floor(near)) : 0;
  let best = -1;
  let bestGap = Number.POSITIVE_INFINITY;
  let at = haystack.indexOf(needle);
  while (at >= 0) {
    const gap = Math.abs(at - target);
    if (gap < bestGap) {
      best = at;
      bestGap = gap;
    }
    at = haystack.indexOf(needle, at + 1);
  }
  return best;
}
