/* ============================================================
 * bz-reader · 想法标签（data/idea-tags.ts）
 *
 * 作者定的口径（fb-20261127-qqg-06）：不建标签库，想法正文里写 `#标签`
 * 就算归类，父子用 `#父/子`。所以标签只活在两处——正文文本、以及为了
 * 列表/筛选临时解析出来的结果，没有任何「标签表」需要维护。
 *
 * 这里全是纯函数：解析、父级匹配、全库汇总、输入框里的 `#` 补全。
 * 渲染在 shell/render/notes.ts，输入框补全在 shell/overlay.ts。
 * ============================================================ */

/** 一条标签的统计：`tag` 是完整路径（`父/子`），`count` 是带它的想法条数 */
export interface IdeaTagStat {
  tag: string;
  count: number;
}

/** 补全候选默认最多给几条 */
const SUGGEST_LIMIT = 8;

/**
 * `#` 前面允许出现的字符：行首、空白、中英文标点和常见开括号。
 *
 * 这条决定「什么算标签」：`page#section` 里的 # 前面是字母，不算；
 * `想法（#重点）` 里的 # 前面是全角括号，算。Obsidian 自己的规则也是
 * 「# 必须在词首」，只是它还认更多边界，这里按中文写作习惯补齐。
 */
const TAG_BOUNDARY = '[\\s(（[【「『"\'“‘<,，.。;；:：!！?？、]';

/**
 * 标签本体允许的字符：Unicode 字母、数字、下划线、连字符、点与层级斜杠。
 *
 * 不用 `[^\s#]+`：那样 `#重点，真的` 会把整个后半句吞进来（逗号也是
 * 非空白字符），标签就脏了。Obsidian 的标签字符集同样不含标点。
 */
const TAG_BODY = /#([\p{L}\p{N}_\-/.]+)/gu;

function tagRe(): RegExp {
  return new RegExp(TAG_BODY.source, 'gu');
}

/**
 * 清洗一段标签原文：去空层级、统一斜杠。
 *
 * 层级不设硬上限：作者说两级够用，但写成三级也该照原样认出来（筛选是
 * 前缀匹配，多一级不影响）。
 */
function cleanTag(raw: string): string {
  const body = String(raw ?? '').replace(/\\/g, '/');
  const parts = body
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.join('/');
}

/** 想法正文里某一处标签：`tag` 是清洗后的完整路径，`start` / `end` 是原文下标 */
export interface IdeaTagHit {
  tag: string;
  /** `#` 在原文里的下标 */
  start: number;
  /** 标签结束位置（不含） */
  end: number;
}

/**
 * 找出正文里每一处标签（不去重、带位置）。
 *
 * 渲染行内标签要用位置把 `#标签` 单独包成一颗小按钮，所以规则与
 * `parseIdeaTags` 必须同一套——这里就是唯一那份遍历，parse 在它上面去重。
 */
export function findIdeaTags(text?: string | null): IdeaTagHit[] {
  const src = String(text ?? '');
  if (!src) return [];
  const out: IdeaTagHit[] = [];
  const boundary = new RegExp(TAG_BOUNDARY);
  const re = tagRe();
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    /* # 必须在词首：前一个字符是字母数字（网址锚点）就不算标签 */
    const before = m.index > 0 ? src[m.index - 1] : '';
    if (before && !boundary.test(before)) continue;
    const tag = cleanTag(m[1]);
    if (!tag) continue;
    out.push({ tag, start: m.index, end: m.index + m[0].length });
  }
  return out;
}

/**
 * 从一段想法正文里解析标签，按出现顺序去重。
 *
 * `undefined` / 空串 / 纯正文一律给空数组：调用方不必先判空。
 */
export function parseIdeaTags(text?: string | null): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const hit of findIdeaTags(text)) {
    if (seen.has(hit.tag)) continue;
    seen.add(hit.tag);
    out.push(hit.tag);
  }
  return out;
}

/**
 * 这条标注的标签是否命中筛选词。
 *
 * 父标签带出所有子标签：点 `#对话` 时 `#对话/父亲视角`、`#对话/孩子说话`
 * 都要出来——这是用户原话里的「按父标签筛选时一并带出所有子标签内容」。
 * 反向不成立：点 `#对话/父亲` 不该把只写了 `#对话` 的带出来。
 */
export function ideaTagMatches(tags: readonly string[] | undefined, filter: string): boolean {
  const q = cleanTag(String(filter ?? '').replace(/^#/, '')).toLowerCase();
  if (!q) return false;
  return (tags ?? []).some((tag) => {
    const v = cleanTag(tag).toLowerCase();
    return v === q || v.startsWith(`${q}/`);
  });
}

function depthOf(tag: string): number {
  return tag.split('/').filter(Boolean).length;
}

/**
 * 全库汇总：计数、补出没直接写过的父级、按「父在前、多的在前」排好。
 *
 * 父级的 count 是**包含子级**的总数（直接写 `#对话` 一次 + 两个子标签
 * 各一次 = 3）：标签云上点父级看到的就是这个数，和筛选结果条数对得上。
 */
export function collectIdeaTags(texts: readonly (string | null | undefined)[]): IdeaTagStat[] {
  const direct = new Map<string, number>();
  for (const text of texts) {
    for (const tag of parseIdeaTags(text)) direct.set(tag, (direct.get(tag) ?? 0) + 1);
  }
  if (!direct.size) return [];

  /* 把父级补进名单：只写过 `#对话/父亲视角` 时，标签云里也得有 `#对话`，
     否则「按父标签筛」没有入口。 */
  const all = new Set<string>(direct.keys());
  for (const tag of direct.keys()) {
    const parts = tag.split('/');
    for (let i = 1; i < parts.length; i += 1) all.add(parts.slice(0, i).join('/'));
  }

  const out: IdeaTagStat[] = [];
  for (const tag of all) {
    let n = direct.get(tag) ?? 0;
    for (const [child, c] of direct) {
      if (child !== tag && child.startsWith(`${tag}/`)) n += c;
    }
    out.push({ tag, count: n });
  }
  out.sort((a, b) => {
    const d = depthOf(a.tag) - depthOf(b.tag);
    if (d) return d;
    if (a.count !== b.count) return b.count - a.count;
    return a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0;
  });
  return out;
}

/**
 * 输入框打 `#` 之后的补全候选：按已输入内容做前缀过滤，父级排前面。
 *
 * 大小写不敏感（`#Tag` 与 `#tag` 视为同一个前缀）；`对话/` 这种已经带了
 * 斜杠的输入只出子标签。
 */
export function ideaTagSuggestions(
  all: readonly IdeaTagStat[],
  typed: string,
  limit = SUGGEST_LIMIT,
): IdeaTagStat[] {
  const q = String(typed ?? '').replace(/^#/, '').toLowerCase();
  const hits = all.filter((s) => !q || s.tag.toLowerCase().startsWith(q));
  const max = Math.max(1, Math.floor(limit) || SUGGEST_LIMIT);
  return hits.slice(0, max);
}

/** 光标前正在打的标签：`start` 是 `#` 的下标，`typed` 是 # 后面已经打出来的字，`end` 是标签结束位置 */
export interface TagQuery {
  start: number;
  typed: string;
  /** 光标后面还连着的同一段标签字符（`#对|话` 的 `话`）：补全时要一起换掉，不能留半截 */
  end: number;
}

/** 标签本体里的一个字符（与 parseIdeaTags 的字符集同一套） */
const TAG_BODY_CHAR = /[\p{L}\p{N}_\-/.]/u;

/**
 * 光标前是不是在打一个标签。
 *
 * 三个条件同时成立才算：最近的 `#` 与光标之间没有空白、`#` 前是词首边界、
 * 中间没有第二个 `#`。任何一个不成立都返回 null——用户在正文中间打 `#`、
 * 网址里的 `#`、已经打完的 `#标签 后面` 都不该弹补全。
 */
export function tagQueryAt(text: string, caret: number): TagQuery | null {
  const src = String(text ?? '');
  if (!src) return null;
  const raw = Number.isFinite(caret) ? Math.floor(caret) : src.length;
  const pos = Math.max(0, Math.min(raw, src.length));

  let hash = -1;
  for (let i = pos - 1; i >= 0; i -= 1) {
    const ch = src[i];
    if (ch === '#') {
      hash = i;
      break;
    }
    /* 空白（含换行）说明这一轮输入已经结束，光标不在标签里 */
    if (/\s/.test(ch)) return null;
  }
  if (hash < 0) return null;

  if (hash > 0 && !new RegExp(TAG_BOUNDARY).test(src[hash - 1])) return null;
  const typed = src.slice(hash + 1, pos);
  if (typed.includes('#')) return null;
  /* 光标停在标签中间时，后面还连着同一段标签字符，要一起算进替换区间 */
  let end = pos;
  while (end < src.length && TAG_BODY_CHAR.test(src[end])) end += 1;
  return { start: hash, typed, end };
}

/**
 * 把补全选中的标签替换进正文。
 *
 * 替换 `[start, end)` 整段（含光标后面的半截旧标签），后面半句原样保留；
 * 末尾补一个空格，方便接着往下写（也避免下一段文字和标签粘在一起）。
 */
export function applyTagCompletion(text: string, query: TagQuery, tag: string): { text: string; caret: number } {
  const src = String(text ?? '');
  const before = src.slice(0, query.start);
  const after = src.slice(query.end);
  /* 后面已经空着或已经跟了空格就不重复补：`#对话 后面` 不该变成两个空格 */
  const pad = after && /^\s/.test(after) ? '' : ' ';
  const insert = `#${tag}${pad}`;
  return { text: `${before}${insert}${after}`, caret: before.length + insert.length };
}
