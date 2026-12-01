/* ============================================================
 * bz-reader · CSS 花括号配对（scripts/css-balance.mjs）
 *
 * 为什么单独成文件：构建脚本（esbuild.config.mjs）与单元测试都要用它，
 * 而构建脚本本身是「执行即构建」的，测试没法 import。
 *
 * 为什么非查不可：CSS 的失败是**静默**的。少一个 `}` 浏览器不报错——
 * CSS 嵌套（Chrome 120+）会把后面所有规则当成它的子规则，随后整条规则
 * 被丢弃，于是从该点起整份样式表都不再生效。2026-12-01 就因此丢了
 * 29% 的样式（overlay.css 后半 + changelog + support + update + 整份
 * mobile.css），手机端划词条、浮层、书架排版一起塌。
 *
 * **必须逐文件查，不能在拼接后查一次**：漏掉的 `{` 会被后面文件的 `}`
 * 抵消，拼接后的全局计数看起来是平衡的——事故当天就是这么漏过的。
 * ============================================================ */

/**
 * 数一遍花括号，返回还开着几层、哪些行开的、哪些行多关。
 *
 * 只做词法扫描：注释与字符串里的 `{` / `}` 不算数（`content: "}"` 是
 * 合法 CSS，不能误报）；字符串外的 `\` 是转义，它后面的字符也不算
 * （`.a\{b` 是合法选择器）。不做语法检查——选择器写没写对不归这里管。
 *
 * @param {string} css 一个 CSS 文件的全文
 * @returns {{
 *   depth: number,
 *   openLines: number[],
 *   extra: number[],
 *   commentOpen: boolean,
 *   quoteOpen: boolean,
 * }}
 *   `depth` 结束时还开着的层数（0 = 正常）；
 *   `openLines` 这些层各自的起始行号（按出现顺序）；
 *   `extra` 多余的 `}` 所在行号——顶层多关一样是错，会吃掉紧跟着的规则；
 *   `commentOpen` 结束时还停在 `/* …` 里；
 *   `quoteOpen` 结束时还停在一条没关的字符串里。
 *   后两种与未闭合的块是同一类静默失效：拼接后会把**后面文件**的规则
 *   整段吞掉（注释）或让解析跑偏（字符串）。
 */
export function cssBalance(css) {
  const openLines = [];
  const extra = [];
  let depth = 0;
  let line = 1;
  let quote = null;
  let comment = false;

  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    const next = css[i + 1];

    if (comment) {
      if (ch === '*' && next === '/') {
        comment = false;
        i++;
      } else if (ch === '\n') line++;
      continue;
    }

    if (quote) {
      if (ch === '\\') {
        /* 转义：反斜杠后面的那个字符原样跳过（`"\""` 里的引号不结束字符串） */
        i++;
        if (next === '\n') line++;
        continue;
      }
      if (ch === quote) quote = null;
      else if (ch === '\n') line++;
      continue;
    }

    if (ch === '/' && next === '*') {
      comment = true;
      i++;
      continue;
    }
    /* 字符串外的转义同理：`.a\{b` 里的 `{` 不是块的开头 */
    if (ch === '\\') {
      i++;
      if (next === '\n') line++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '{') {
      depth++;
      openLines.push(line);
      continue;
    }
    if (ch === '}') {
      if (depth === 0) extra.push(line);
      else {
        depth--;
        openLines.pop();
      }
      continue;
    }
    if (ch === '\n') line++;
  }

  return { depth, openLines, extra, commentOpen: comment, quoteOpen: quote !== null };
}

/**
 * 一批源样式的体检结果（空数组 = 全部平衡）。
 *
 * 把「怎么判」和「判完怎么办」分开：这里只产出可读的问题清单，由调用方
 * 决定是抛错中止构建（once / production），还是打印后继续（watch）。
 * 分开之后测试能直接锁住「真实样式目录是干净的」「坏文件会被点名」，
 * 不用去 spawn 一次完整构建。
 *
 * 每个文件**独立**判：两个文件一个少 `}`、一个多 `}`，拼起来总数是平的，
 * 这里仍然报两条——那正是「必须逐文件」的意义。
 *
 * @param {{ file: string, css: string }[]} entries
 * @returns {{ file: string, message: string }[]}
 */
export function cssProblems(entries) {
  const out = [];
  for (const { file, css } of entries) {
    const { depth, openLines, extra, commentOpen, quoteOpen } = cssBalance(css);
    if (commentOpen) {
      out.push({ file, message: "文件末尾的 /* 注释没有闭合，后面拼接进来的规则会被整段吞掉" });
    }
    if (quoteOpen) {
      out.push({ file, message: "有字符串没有闭合（引号一直开到文件末尾），它后面的规则会被解析跑偏" });
    }
    if (openLines.length) {
      out.push({ file, message: `第 ${openLines.join("、")} 行的 { 没有闭合（结束时还开着 ${depth} 层）` });
    }
    if (extra.length) {
      out.push({ file, message: `第 ${extra.join("、")} 行多出一个 }` });
    }
  }
  return out;
}
