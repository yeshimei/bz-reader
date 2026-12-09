/* ============================================================
 * bz-reader · 想法正文里的行内标签（render/idea-inline.ts）
 *
 * 作者定的样子（2026-12-09）：标签不另起一排胶囊，就长在想法正文里，
 * 和 Obsidian 阅读态的 `#标签` 一样——淡底、小字、跟文字同一条基线。
 * 卡片、阅读器气泡、只读全文都用这一份渲染，省得三处各写一套。
 *
 * 纯函数：只依赖 data/idea-tags 的解析与 render/html 的转义，单测直接调。
 * ============================================================ */

import { findIdeaTags } from '../../data/idea-tags';
import { esc } from './html';

export interface IdeaTextOpts {
  /** 默认 true：标签是一颗 button，点按走 `notetag` 筛选 */
  clickable?: boolean;
}

/**
 * 把想法正文里的 `#标签` 包成行内小标签，其余文字原样转义。
 *
 * 位置来自 `findIdeaTags`，与 `parseIdeaTags` 同一套规则：网址里的 `#`、
 * Markdown 的 `# 标题` 都不会被当成标签。
 */
export function ideaTextHtml(text: string | null | undefined, opts: IdeaTextOpts = {}): string {
  const src = String(text ?? '');
  if (!src) return '';
  const hits = findIdeaTags(src);
  if (!hits.length) return esc(src);
  const clickable = opts.clickable !== false;
  let out = '';
  let last = 0;
  for (const hit of hits) {
    out += esc(src.slice(last, hit.start));
    const label = esc(src.slice(hit.start, hit.end));
    out += clickable
      ? `<button type="button" class="bzs-itag" data-act="notetag" data-v="${esc(hit.tag)}">${label}</button>`
      : `<span class="bzs-itag">${label}</span>`;
    last = hit.end;
  }
  out += esc(src.slice(last));
  return out;
}
