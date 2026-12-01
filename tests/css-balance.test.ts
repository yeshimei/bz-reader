import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cssBalance, cssProblems } from '../scripts/css-balance.mjs';

/* 2026-12-01 事故回归：`f349e71` 在 overlay.css 插新块时吃掉了
   `.bzs-toolbar-tip.tooltip` 的闭合花括号。浏览器把这之后的所有规则
   当成嵌套子规则吞掉，整份 styles.css 只解析到 71%（1696/2230 条），
   手机端划词条、浮层、整份 mobile.css 一起失效。

   这道校验必须在**拼接之前、按文件**跑：拼接后全局计数会被后面的内容
   抵消，看起来是平衡的（事故当天就是这么漏过的）。 */
const MISSING_BRACE = `.bzs-toolbar-tip.tooltip {
  z-index: calc(var(--z-toast) + 1);

.bzs-tb.is-icon .bzs-sbtn.is-kb-done {
  color: var(--copper);
}
`;

const balanced = (css: string): void => {
  const r = cssBalance(css);
  expect(r.depth).toBe(0);
  expect(r.openLines).toEqual([]);
  expect(r.extra).toEqual([]);
  expect(r.commentOpen).toBe(false);
  expect(r.quoteOpen).toBe(false);
};

describe('cssBalance', () => {
  it('平衡的样式表：深度归零、没有未闭合与多余', () => {
    balanced(`.a { color: red; }
.b { position: fixed; }
`);
  });

  it('少一个花括号：报出那条规则的起始行', () => {
    const r = cssBalance(MISSING_BRACE);
    expect(r.depth).toBe(1);
    expect(r.openLines).toEqual([1]);
  });

  it('多一个花括号：报出行号', () => {
    const r = cssBalance(`.a { color: red; }
}
`);
    expect(r.depth).toBe(0);
    expect(r.extra).toEqual([2]);
  });

  it('注释里的花括号不计', () => {
    balanced(`/* { } { */
.a { color: red; }
`);
  });

  it('字符串里的花括号不计', () => {
    balanced(`.a::after { content: "}"; }
.b::before { content: '{'; }
`);
  });

  it('转义引号不提前结束字符串', () => {
    balanced(`.a::after { content: "\\""; }
`);
  });

  it('@media 与嵌套规则都按括号深度算', () => {
    balanced(`@media (max-width: 820px) {
  .a { color: red; }
  @supports (display: grid) {
    .b { display: grid; }
  }
}
`);
  });

  it('多层未闭合只报最后剩下的那几层', () => {
    const r = cssBalance(`.a {
  .b {
}
`);
    expect(r.depth).toBe(1);
    expect(r.openLines).toEqual([1]);
  });

  /* 未闭合的注释与未闭合的块是同一类静默失效：拼接后它会把**后面文件**的
     规则一起吞进注释里，浏览器同样不报错。 */
  it('未闭合的注释单独标记', () => {
    const r = cssBalance(`.a { color: red; }
/* 忘了关
.b { color: blue; }
`);
    expect(r.commentOpen).toBe(true);
  });

  it('未闭合的字符串单独标记', () => {
    const r = cssBalance(`.a::after { content: "没关; }
`);
    expect(r.quoteOpen).toBe(true);
  });

  it('字符串外的反斜杠转义不算括号（`.a\\{b` 是合法选择器）', () => {
    balanced(`.a\\{b { color: red; }
`);
  });
});

describe('cssProblems', () => {
  it('干净的样式不报问题', () => {
    expect(cssProblems([{ file: 'a.css', css: '.a { color: red; }\n' }])).toEqual([]);
  });

  it('坏文件被点名，且带行号', () => {
    const problems = cssProblems([{ file: 'src/shell/styles/overlay.css', css: MISSING_BRACE }]);
    expect(problems).toHaveLength(1);
    expect(problems[0].file).toBe('src/shell/styles/overlay.css');
    expect(problems[0].message).toContain('第 1 行');
  });

  /* 「必须逐文件」的行为断言：一个少 `}`、一个多 `}`，拼起来总数是平的；
     如果实现改成「先拼接再数一次」，这条会变成 0 条问题。 */
  it('逐文件判：单看各自不配平就报，哪怕拼起来总数是平的', () => {
    const problems = cssProblems([
      { file: 'a.css', css: '.a {\n  color: red;\n' },
      { file: 'b.css', css: '}\n.b { color: blue; }\n' },
    ]);
    expect(problems).toHaveLength(2);
    expect(problems.map((p) => p.file)).toEqual(['a.css', 'b.css']);
  });

  /* 真目录回归：13 个源样式现在必须是干净的。这条同时锁住「校验真的读到了
     每个文件」——把某个文件改坏就会红，而不是只有单元用例红。 */
  it('仓库里真实的 13 个源样式全部平衡', () => {
    const root = process.cwd();
    const files = [
      'src/core/ui/tokens.css',
      'src/styles.css',
      'tokens.css',
      'common.css',
      'study.css',
      'sidebar.css',
      'reader.css',
      'overlay.css',
      'changelog.css',
      'changelog-roadmap.css',
      'support.css',
      'update.css',
      'mobile.css',
    ].map((f) => (f.includes('/') ? join(root, f) : join(root, 'src/shell/styles', f)));

    const entries = files.map((file) => ({ file, css: readFileSync(file, 'utf8').replace(/\r\n?/g, '\n') }));
    expect(cssProblems(entries)).toEqual([]);
  });
});
