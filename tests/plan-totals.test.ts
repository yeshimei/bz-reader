import { describe, expect, it } from 'vitest';

/**
 * 对照表底部的合计（商品图上那两个数：38 项 / 74 项）。
 *
 * 这两个数不是手工维护的文案，而是「表里打勾的行数」。写死的话，下次
 * 加一行忘了改，弹层就会对外少报一项——这张表是用户决定要不要付钱
 * 的地方，数字必须跟着表走。
 *
 * 2026-12-10：路线图段整段去掉（PDF 重排 / 整章翻译 / 界面动效），补了
 * 四行已上线的功能（划词工具条、选中自动划线、页码与章节名、阅读记录）。
 * 表里每一行现在至少打一个勾，所以「全表行数 = 高级版项数」。
 */

import { PLAN_GROUPS, PLAN_TABLE, planTotals } from '../src/data/entitlement';

describe('对照表合计', () => {
  it('基础版 38 项、高级版 74 项', () => {
    expect(planTotals()).toEqual({ free: 38, pro: 74 });
  });

  it('合计就是打勾的行数，不是总行数', () => {
    const t = planTotals();
    expect(t.free).toBe(PLAN_TABLE.filter((r) => r.free === 'yes').length);
    expect(t.pro).toBe(PLAN_TABLE.filter((r) => r.pro === 'yes').length);
    expect(PLAN_TABLE.length).toBe(74);
    /* 路线图走了之后不再有「两版都不打勾」的行 */
    expect(PLAN_TABLE.length - t.pro).toBe(0);
    expect(PLAN_TABLE.filter((r) => r.free === 'no' && r.pro === 'no')).toHaveLength(0);
  });

  it('路线图段已经不在分组表里', () => {
    expect(PLAN_GROUPS.some((g) => (g.key as string) === 'roadmap')).toBe(false);
  });
});
