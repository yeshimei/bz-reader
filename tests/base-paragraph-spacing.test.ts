import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * base 书排版：正文默认自带一套书的段距/标题/列表/引用等版式（iframe 里
 * 宿主 Markdown 样式作用域不生效）；用户把段间距滑杆调到正值时
 * （根节点带 has-paragraph-spacing）再用偏好变量覆盖段落外边距。
 */
describe('base 排版样式', () => {
  const css = readFileSync(
    fileURLToPath(new URL('../src/shell/styles/reader.css', import.meta.url)),
    'utf8',
  );

  it('正文默认有段落间距，has-paragraph-spacing 用偏好覆盖', () => {
    const rule =
      /\.bzr-base-book\.has-paragraph-spacing \.bzr-base-chapter-body p\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('margin-top: 0');
    expect(rule).toContain('margin-bottom: var(--bzr-base-paragraph-spacing');
    const base = /\.bzr-base-book \.bzr-base-chapter-body p\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(base).toContain('margin');
  });

  it('标题、列表、引用、代码、表格与分隔线都有基本排版规则', () => {
    for (const sel of [
      '\\.bzr-base-book \\.bzr-base-chapter-body h2',
      '\\.bzr-base-book \\.bzr-base-chapter-body ul',
      '\\.bzr-base-book \\.bzr-base-chapter-body li',
      '\\.bzr-base-book \\.bzr-base-chapter-body blockquote',
      '\\.bzr-base-book \\.bzr-base-chapter-body pre',
      '\\.bzr-base-book \\.bzr-base-chapter-body table',
      '\\.bzr-base-book \\.bzr-base-chapter-body hr',
    ]) {
      expect(css, sel).toMatch(new RegExp(`${sel}[^{]*\\{[^}]*\\}`));
    }
  });
});