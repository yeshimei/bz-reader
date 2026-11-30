import { describe, expect, it } from 'vitest';
import { readMetaDraft } from '../src/shell/meta-draft';

/* ── 编辑弹层的草稿读取（2026-11-30 review R1） ──
 * 弹层里点「上传封面 / 还原封面 / 保存时书名为空」都会整块重画。
 * 重画前必须先把三个输入框的现值摊成一份草稿，否则没保存的字就被冲回原值。
 * 这里只钉「从哪个节点读、缺了怎么办」，DOM 不必是真的。 */

interface FakeInput {
  value: string;
}

/** 只实现 querySelector 的假弹层：按 data-role 返回带 value 的输入框 */
function fakeRoot(values: Record<string, string>): ParentNode {
  return {
    querySelector: (selector: string): FakeInput | null => {
      const m = /\[data-role="([^"]+)"\]/.exec(selector);
      const role = m?.[1];
      if (!role || !(role in values)) return null;
      return { value: values[role] };
    },
  } as unknown as ParentNode;
}

describe('readMetaDraft', () => {
  it('三个输入框的现值都要读到', () => {
    const draft = readMetaDraft(
      fakeRoot({ metatitle: '新书名', metaauthor: '新作者', metadesc: '新简介' }),
    );
    expect(draft).toEqual({ title: '新书名', author: '新作者', description: '新简介' });
  });

  it('节点缺了（弹层还没渲染完）返回空串，而不是抛错', () => {
    expect(readMetaDraft(fakeRoot({ metatitle: '只有书名' }))).toEqual({
      title: '只有书名',
      author: '',
      description: '',
    });
    expect(readMetaDraft(null)).toEqual({ title: '', author: '', description: '' });
  });

  it('用户清空的框读成空串（不是 undefined，重画时不会被 ?? 回填成原值）', () => {
    const draft = readMetaDraft(fakeRoot({ metatitle: '', metaauthor: '', metadesc: '' }));
    expect(draft.title).toBe('');
  });
});
