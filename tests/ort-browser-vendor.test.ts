import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 社区目录预审的 Direct Filesystem Access 警告：
 * 内置的 ONNX Runtime（浏览器版）胶水里带着 Node.js 的 fs 分支，打包进 main.js
 * 后会被判成直接访问文件系统。这里把「vendor 里不许再出现 Node fs」钉住，
 * 避免以后重下 vendor 文件时又把警告带回来。
 */
describe('内置 ORT 浏览器包：不含 Node.js fs 访问', () => {
  const source = readFileSync(join(__dirname, '..', 'src', 'vendor', 'ort-wasm.cjs'), 'utf8');

  it('没有 require("fs") / require("worker_threads")', () => {
    expect(source).not.toMatch(/require\(\s*["'](?:node:)?fs["']\s*\)/);
    expect(source).not.toMatch(/require\(\s*["']worker_threads["']\s*\)/);
  });

  it('没有 readFileSync / writeFileSync / readFile 这类 Node fs 调用', () => {
    expect(source).not.toContain('readFileSync');
    expect(source).not.toContain('writeFileSync');
    expect(source).not.toMatch(/\.readFile\s*\(/);
  });
});