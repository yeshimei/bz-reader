/* ============================================================
 * bz-reader · 编辑弹层的草稿（shell/meta-draft.ts）
 *
 * 「编辑书籍信息」弹层里点任何按钮都可能整块重画（上传 / 还原封面、
 * 保存时书名为空…）。重画会把输入框换成模板新节点，用户刚打了一半的
 * 书名 / 作者 / 简介就没了。
 *
 * 所以输入时就要把三个框的现值摊成一份草稿，重画时按它回填；
 * 这里只负责「从哪读」，写状态与重绘在 shell 层做。
 * ============================================================ */
import type { MetaEditInput } from '../data/book-edit';

/** 草稿与写库入参同形：都是书名 / 作者 / 简介三项 */
export type MetaDraft = MetaEditInput;

/**
 * 从弹层 DOM 读三个输入框的现值。
 *
 * 传入弹层自己的 root（不要在全局 document 上摸：别的弹层也可能有
 * `data-role` 同名的输入框）；缺省退回 document。
 * 节点不存在时返回空串而不是 undefined——重画时 `??` 会把 undefined
 * 回填成数据里的旧值，正是要避免的事。
 */
export function readMetaDraft(root?: ParentNode | null): MetaDraft {
  const scope: ParentNode | null = root ?? (typeof document !== 'undefined' ? document : null);
  const read = (role: string): string => {
    const el = scope?.querySelector<HTMLInputElement>(`[data-role="${role}"]`);
    return el?.value ?? '';
  };
  return { title: read('metatitle'), author: read('metaauthor'), description: read('metadesc') };
}
