import { describe, expect, it } from 'vitest';
import { MAX_BUNDLE_BYTES, bundleProblems } from '../scripts/check-bundle.mjs';

/* 1.10.0 社区预审两条 Warning 的本地回归：
   ① main.js 超过 5 MB；② 打包进来的 Node.js fs 访问。
   构建产物闸必须在 production 构建阶段就把这两类问题拦下来。 */
describe('bundleProblems（社区产物闸）', () => {
  it('体积未超限且没有 fs 特征时通过', () => {
    expect(bundleProblems(MAX_BUNDLE_BYTES, 'console.log("ok");')).toEqual([]);
  });

  it('体积超过 5,000,000 字节时拦截', () => {
    const problems = bundleProblems(MAX_BUNDLE_BYTES + 1, 'console.log("ok");');
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('体积');
  });

  it.each([
    'require("fs")',
    "require('node:fs')",
    'from "fs"',
    '"node:fs"',
    'readFileSync(',
    'writeFileSync(',
  ])('产物出现 %s 时拦截', (snippet) => {
    const problems = bundleProblems(100, `var x = ${snippet};`);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join('\n')).toContain('Node.js 文件系统访问');
  });
});