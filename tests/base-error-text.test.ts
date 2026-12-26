import { describe, expect, it } from 'vitest';
import { resolveBaseBook } from '../src/data/base-book';
import { baseResolveErrorText } from '../src/engine/base/error-text';
import { setLocale } from '../src/i18n';

function resolve(source: string) {
  return resolveBaseBook({ source, basePath: 'Books/测试.base', vault: { files: [] } });
}

describe('base 书解析错误文案（中文界面不露英文技术串）', () => {
  it('缺 views 时给出中文说明', () => {
    const result = resolve('filters:\n  file.ext == "md"\n');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const text = baseResolveErrorText(result.error);
    expect(text).toContain('.base 文件结构不完整');
    expect(text).toContain('缺少视图定义');
    expect(text).not.toContain('base file has no views');
  });

  it('顶层/首视图/排序/limit/公式结构错误都换成中文', () => {
    const cases: Array<[string, string]> = [
      ['- a\n- b\n', '顶层必须是键值映射'],
      ['views:\n  - text\n', '第一个视图必须是键值映射'],
      ['views:\n  - type: table\n    sort: nope\n', '排序设置'],
      ['views:\n  - type: table\n    limit: -1\n', '数量限制'],
      ['views:\n  - type: table\nformulas: nope\n', '公式设置'],
    ];
    for (const [source, expected] of cases) {
      const result = resolve(source);
      expect(result.ok, source).toBe(false);
      if (result.ok) continue;
      const text = baseResolveErrorText(result.error);
      expect(text, source).toContain(expected);
      expect(text, source).not.toMatch(/must be|has no views|unsupported|non-negative/);
    }
  });

  it('认不出的结构错误也回退到统一中文检查建议', () => {
    setLocale('zh');
    const text = baseResolveErrorText({
      stage: 'structure',
      message: 'something totally unexpected',
    });
    expect(text).toContain('请检查 YAML 里的 views、filters、sort、limit 和 formulas 写法');
    expect(text).not.toContain('something totally unexpected');
  });
});