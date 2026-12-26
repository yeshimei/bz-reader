/* ============================================================
 * bz-reader · base 解析错误的中文文案（engine/base/error-text.ts）
 *
 * `data/base-book.ts` 的报错信息是给开发看的英文技术串；直接拼到
 * 「.base 文件结构不完整：{detail}」里会在中文界面露出一截英文。
 * 这里按阶段与关键字换成用户看得懂的说明；认不出的结构错误给
 * 统一检查建议，不再透出原始英文。
 * ============================================================ */
import { t } from '../../i18n';
import type { BaseResolveError } from '../../data/base-book';

function structureDetail(message: string): string {
  const text = message.trim();
  if (/no views/i.test(text)) return t('base.error.structure.noViews');
  if (/must be a YAML mapping/i.test(text)) return t('base.error.structure.rootNotMapping');
  if (/first view.*mapping/i.test(text)) return t('base.error.structure.viewNotMapping');
  if (/filter|operator/i.test(text)) return t('base.error.structure.filter');
  if (/sort|direction/i.test(text)) return t('base.error.structure.sort');
  if (/limit/i.test(text)) return t('base.error.structure.limit');
  if (/formula/i.test(text)) return t('base.error.structure.formulas');
  return t('base.error.structure.other');
}

export function baseResolveErrorText(error: BaseResolveError): string {
  if (error.stage === 'structure') {
    return t('base.error.structure', { detail: structureDetail(error.message) });
  }
  const detail = [
    error.property ? `${error.property}:` : '',
    error.message,
    error.expression && error.expression !== error.message ? `[${error.expression}]` : '',
  ]
    .filter(Boolean)
    .join(' ');
  if (error.stage === 'parse') return t('base.error.parse', { detail });
  if (error.stage === 'filter' || error.stage === 'formula') {
    return t('base.error.filter', { detail });
  }
  return t('base.error.generic', { detail });
}