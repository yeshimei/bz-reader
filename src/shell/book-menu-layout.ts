/* ============================================================
 * 书卡菜单：分组与桌面定位（纯函数）
 *
 * 正式菜单条目仍由 book-menu.ts 决定；这里只负责桌面样张的两件事：
 *   1. 把同一频次的条目并成一段，段与段之间才画分隔线；
 *   2. 让浮层避开窗口四边，窗口太矮时从顶部开始、内部滚动。
 *
 * 手机端继续用宿主原生 Menu，不经过这里。
 * ============================================================ */
import type { BookMenuAction, BookMenuItem } from './book-menu';

const GROUP_OF: Record<BookMenuAction, string> = {
  open: 'content',
  relocate: 'content',
  detail: 'content',
  review: 'content',
  enrich: 'content',
  export: 'content',
  fav: 'status',
  done: 'status',
  editmeta: 'organize',
  shelf: 'organize',
  remove: 'archive',
  restore: 'archived-main',
  purge: 'archived-danger',
};

/**
 * 按 `book-menu.ts` 的动作并组，保持原顺序。
 *
 * 归档书只有「恢复 / 详情 / 导出」一段和「彻底删除」一段：三个恢复动作
 * 都在回答「怎么把它弄回来 / 看它是什么 / 导出」，不该被详情的常规分组拆开。
 */
export function bookMenuGroups(items: readonly BookMenuItem[]): BookMenuItem[][] {
  if (!items.length) return [];
  if (items.some((i) => i.act === 'restore')) {
    const main = items.filter((i) => i.act !== 'purge');
    const danger = items.filter((i) => i.act === 'purge');
    const groups = [main, danger].filter((g) => g.length > 0);
    return groups;
  }
  const groups: BookMenuItem[][] = [];
  let last = '';
  for (const item of items) {
    const group = GROUP_OF[item.act] ?? `other-${item.act}`;
    if (group !== last) {
      groups.push([item]);
      last = group;
    } else {
      groups[groups.length - 1].push(item);
    }
  }
  return groups;
}

export interface BookMenuPoint {
  x: number;
  y: number;
}

export interface BookMenuSize {
  width: number;
  height: number;
}

export interface BookMenuViewport {
  width: number;
  height: number;
}

export interface BookMenuPlacement {
  left: number;
  top: number;
}

/**
 * 桌面浮层定位：优先贴鼠标，右边放不下翻左，下面放不下翻上；
 * 窗体比菜单还矮时钉在顶部，剩下的交给菜单内部滚动。
 */
export function placeBookMenu(
  anchor: BookMenuPoint,
  size: BookMenuSize,
  viewport: BookMenuViewport,
  margin = 8,
): BookMenuPlacement {
  const maxLeft = Math.max(margin, viewport.width - size.width - margin);
  let left = anchor.x;
  if (left + size.width > viewport.width - margin) left = anchor.x - size.width;
  left = Math.max(margin, Math.min(left, maxLeft));

  const maxTop = Math.max(margin, viewport.height - size.height - margin);
  let top = anchor.y;
  if (top + size.height > viewport.height - margin) top = anchor.y - size.height;
  top = Math.max(margin, Math.min(top, maxTop));

  return { left, top };
}
