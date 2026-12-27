/* ============================================================
 * bz-reader · main.js 产物闸（scripts/check-bundle.mjs）
 *
 * 社区目录预审的两条硬限制，在本地构建时先拦住：
 *   · RELEASES：main.js 不能超过 5 MB（这里按 5,000,000 字节留余量）
 *   · BEHAVIOR：不能出现 Node.js fs 访问（Direct Filesystem Access）
 * 构建脚本会在每次构建结束时调用 bundleProblems；也可以单独跑：
 *   node scripts/check-bundle.mjs dist/pro/main.js
 * ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MAX_BUNDLE_BYTES = 5_000_000;

/** 会触发 Direct Filesystem Access 警告的 Node.js 文件系统特征 */
export const NODE_FS_PATTERNS = [
  { label: 'require("fs")', re: /require\(\s*["'](?:node:)?fs["']\s*\)/ },
  { label: 'from "fs"', re: /from\s*["'](?:node:)?fs["']/ },
  { label: 'node:fs', re: /["']node:fs["']/ },
  { label: 'readFileSync', re: /\breadFileSync\b/ },
  { label: 'writeFileSync', re: /\bwriteFileSync\b/ },
];

/** 返回产物不达标的原因列表；空数组 = 过闸 */
export function bundleProblems(bytes, text) {
  const problems = [];
  if (bytes > MAX_BUNDLE_BYTES) {
    problems.push(`main.js 体积 ${bytes} 字节，超过社区上限 ${MAX_BUNDLE_BYTES} 字节（5 MB）`);
  }
  for (const { label, re } of NODE_FS_PATTERNS) {
    if (re.test(text)) problems.push(`main.js 含 Node.js 文件系统访问：${label}`);
  }
  return problems;
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const file = path.resolve(process.argv[2] || path.join(root, 'dist', 'pro', 'main.js'));
  if (!fs.existsSync(file)) {
    console.error(`✗ 找不到构建产物：${file}（先跑 node esbuild.config.mjs once）`);
    process.exit(1);
  }
  const bytes = fs.statSync(file).size;
  const text = fs.readFileSync(file, 'utf8');
  const problems = bundleProblems(bytes, text);
  if (problems.length) {
    console.error(`✗ ${file} 未过社区产物闸：`);
    for (const p of problems) console.error(`  · ${p}`);
    process.exit(1);
  }
  console.log(`✓ ${file}：${(bytes / 1024).toFixed(1)} KB（≤ 5 MB），无 Node.js fs 访问`);
}