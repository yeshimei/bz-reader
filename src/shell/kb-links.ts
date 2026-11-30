/* ============================================================
 * bz-reader · 知识盒链接的出口（shell/kb-links.ts）
 *
 * 存过名词 / 段落之后，这条划线就多了一处可点的出口。两种长相：
 *   · `kbLinksHtml`——「类型 + 笔记名」的小标签，笔记页的标注卡用；
 *   · `kbViewButtonsHtml`——「查看名词 / 查看段落」动作按钮，只给
 *     **文字工具条与侧栏划线列表**用（2026-12-01 作者定：划线浮层里不出现
 *     独立浮窗，想法气泡里也不放，免得被读成「名词写进了想法」）。
 *
 * 点击都交给动作表的 `kbopen`：优先让 bz 开预览窗，老版本退回打开笔记。
 * 点击行为共用一份；长相按场合分（标签 / 动作按钮），不会各长各的。
 * ============================================================ */
import { t } from '../i18n';
import { kbLinkLabel } from '../data/kb-link';
import type { KbLink } from '../data/schema';
import { esc } from './render/html';

/** 一格一颗按钮；没有链接就返回空串（调用方不用自己判） */
export function kbLinksHtml(list?: KbLink[]): string {
  if (!list?.length) return '';
  const items = list.map((k) => {
    const name = kbLinkLabel(k.path) || k.path;
    const kind = t(k.kind === 'term' ? 'kb.kind.term' : 'kb.kind.passage');
    return `<button type="button" class="bzs-kblink${k.kind === 'passage' ? ' is-passage' : ''}" data-act="kbopen" data-path="${esc(
      k.path,
    )}"><span class="bzs-sr-only">${esc(name)}</span><span class="k">${esc(kind)}</span>${esc(name)}</button>`;
  });
  return `<div class="bzs-kblinks">${items.join('')}</div>`;
}

/**
 * 划线最下面那一行「查看名词 / 查看段落」（2026-11-30）。
 *
 * 用户要的是「存过之后不在想法里写内容，划线下给一个查看按钮」——所以这里
 * 的文案是**动作**，点下去才打开知识盒那篇笔记的预览窗（`kbopen`），
 * 不是把链接当成想法的一部分展示。
 *
 * 笔记名跟在动作名后面（`查看名词 · 心流`）：一条划线可能名词、段落各存过
 * 一篇，只写动作名就分不出点开的是哪一篇。名字拿不到时只写动作名。
 */
export function kbViewButtonsHtml(list?: KbLink[]): string {
  if (!list?.length) return '';
  const items = list.map((k) => {
    const action = t(k.kind === 'term' ? 'tool.termView' : 'tool.passageView');
    const name = kbLinkLabel(k.path);
    const label = name ? `${action} · ${name}` : action;
    return `<button type="button" class="bzs-kbview is-${k.kind}" data-act="kbopen" data-path="${esc(
      k.path,
    )}">${esc(label)}</button>`;
  });
  return `<div class="bzs-kbviews">${items.join('')}</div>`;
}
