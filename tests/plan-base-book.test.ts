import { describe, expect, it } from 'vitest';
import { PLAN_GROUPS, PLAN_TABLE, planTotals } from '../src/data/entitlement';
import { LOCALES, setLocale } from '../src/i18n';
import { PLAN_TEXT_PACK, planLabel } from '../src/i18n/plan';

describe('对照表 · .base 书单当书读（PR #5，基础版免费）', () => {
  it('在导入段末尾新增 baseBook 行，两栏都打勾、不挂能力位', () => {
    const g = PLAN_GROUPS.find((x) => x.key === 'import');
    expect(g?.rows).toEqual(['formats', 'clipEpub', 'baseBook']);
    const row = PLAN_TABLE.find((r) => r.key === 'baseBook');
    expect(row?.name).toBe('.base 书单当书读');
    expect(row?.free).toBe('yes');
    expect(row?.pro).toBe('yes');
    expect(row?.cap).toBeUndefined();
    const at = PLAN_TABLE.findIndex((r) => r.key === 'baseBook');
    expect(PLAN_TABLE[at + 1]?.key).toBe('pdfView');
  });

  it('八种语言行名都已填好', () => {
    for (const locale of LOCALES) {
      setLocale(locale);
      const label = planLabel('baseBook');
      expect(label, locale).toContain('.base');
      expect(label.trim().length, locale).toBeGreaterThan(4);
    }
    setLocale('zh');
    expect(Object.keys(PLAN_TEXT_PACK)).toContain('baseBook');
  });

  it('合计随表更新为 39 / 75', () => {
    expect(planTotals()).toEqual({ free: 39, pro: 75 });
  });
});