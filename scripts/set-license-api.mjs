#!/usr/bin/env node
/* ============================================================
 * set-license-api.mjs —— 在线更换授权验证地址（docs/license.json）
 *
 *   node scripts/set-license-api.mjs                          # 看当前地址
 *   node scripts/set-license-api.mjs https://new.example/lic   # 换地址
 *   node scripts/set-license-api.mjs --reset                  # 回到默认 https://baizai.xyz/lic
 *
 * 只改 docs/license.json；改完推到 GitHub + 码云 master（两条通道都要到）。
 * 插件启动时（缓存过期 24 小时）或在线验证失败时会三源各拉一次：
 * 拉到就用新地址，拉不到继续用上次缓存 / 默认地址。
 * 只接受 https 地址；协议写错、带查询串的地址直接拒绝。
 * ============================================================ */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_BASE = 'https://baizai.xyz/lic';
const here = dirname(fileURLToPath(import.meta.url));
const configPath = join(here, '..', 'docs', 'license.json');
const args = process.argv.slice(2);

function normalize(raw) {
  const s = String(raw || '').trim().replace(/\/+$/, '');
  if (!s || s.length > 200) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' || !u.hostname || u.search || u.hash) return '';
  } catch {
    return '';
  }
  return s;
}

function currentBase() {
  try {
    const raw = JSON.parse(readFileSync(configPath, 'utf8'));
    return normalize(raw && raw.apiBase) || DEFAULT_BASE;
  } catch {
    return DEFAULT_BASE;
  }
}

const current = currentBase();

if (!args.length) {
  console.log(`当前授权验证地址：${current}`);
  process.exit(0);
}

const target = normalize(args.includes('--reset') ? DEFAULT_BASE : args[0]);
if (!target) {
  console.error('地址不合法：只接受 https:// 开头、不带查询串的地址');
  process.exit(1);
}

if (target === current) {
  console.log(`地址没变，仍是：${current}`);
  process.exit(0);
}

const today = new Date().toISOString().slice(0, 10);
writeFileSync(configPath, `${JSON.stringify({ apiBase: target, updatedAt: today }, null, 2)}\n`);
console.log(`${current} → ${target}`);
console.log('已写入 docs/license.json：推到 GitHub 与码云 master 后，客户端 24 小时内（或验证失败重试时）生效。');