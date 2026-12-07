/* ============================================================
 * bz-reader · 范围按钮与勾选列表（shell/render/range-ui.ts）
 *
 * 书架搜索页与笔记页用的是同一套范围交互：全部 / 分类 / 指定几本。
 * 文案、按钮、勾选行都长一样，只有动作名不同（searchrange / noterange），
 * 所以 HTML 收在这里写一遍，两个页面各传一个动作名。
 * ============================================================ */
import { rangeLabel, type CrossSearchScope } from '../../ui/cross-search-scope';
import { t } from '../../i18n';
import { esc, ico } from './html';

/** 范围按钮：显示当前范围与总数，点开是原生的范围菜单 */
export function rangeButtonHtml(scope: CrossSearchScope, total: number, act: string): string {
  return `<button type="button" class="bzs-desk-range" data-act="${esc(act)}">${esc(
    t('search.range', { label: rangeLabel(scope, total) }),
  )}</button>`;
}

/**
 * 「选择要搜的书」的勾选列表。
 *
 * 书单是全部在架书（含没有标注的）：先圈书再搜，书单缺一本就圈不到了。
 * 列表在面板内部滚动，长书单不会把整页撑长。
 */
export function rangePickListHtml(
  scope: CrossSearchScope,
  books: ReadonlyArray<{ id: string; title: string }>,
  act: string,
): string {
  const picked = new Set(scope.kind === 'books' ? scope.ids : []);
  return `<div class="bzs-desk-pick">${
    books.length
      ? books
          .map(
            (b) =>
              `<button type="button" class="bzs-desk-pickrow${
                picked.has(b.id) ? ' is-on' : ''
              }" data-act="${esc(act)}" data-id="${esc(b.id)}"><span class="bzs-desk-pickbox">${
                picked.has(b.id) ? ico('check') : ''
              }</span><span class="bzs-desk-pickt">${esc(b.title)}</span></button>`,
          )
          .join('')
      : `<div class="bzs-empty">${esc(t('search.range.none'))}</div>`
  }</div>`;
}
