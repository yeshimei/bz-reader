#!/usr/bin/env node
/* ============================================================
 * check-license-parity.mjs —— 三边授权核心一致性自检
 *
 *   node scripts/check-license-parity.mjs
 *   node scripts/check-license-parity.mjs --review=../worktrees/bz-review-x --bill=../worktrees/bz-bill-x
 *
 * 为什么要有它（2026-11-28）：
 *   授权逻辑在 bz Reader / bz Review / bz Bill 各有一份（目录不同、前缀不同），
 *   修一处漏两处是这里最常见的线上事故——「Reader 修好了，Bill 还能绕过」。
 *   这个脚本不比较整份文件（各插件保留自己的码前缀与能力位），只钉住
 *   **必须逐条一致的行为不变量**，谁掉队就在谁那行报红。
 *
 * 查什么：
 *   1. 激活顺序：本地判死 → 验签 → 联网核名单；
 *   2. 首次激活必须联网，且名单下载能区分「本机没网 / 源不可达」；
 *   3. 名单验签按原文数组（signIds / signHashes），过滤只用于匹配；
 *   4. 可信时钟上限 90 天，且有脏锚点自愈；
 *   5. 内置停用名单与 docs/revoked.json 同步（改了名单忘了跑 gen:revoked 会红）；
 *   6. 设置页显示「上次核对」与失败原因，失败时有重试入口。
 *
 * 退出码：0 = 全过；1 = 有落项。CI / 发版前可直接跑。
 * ============================================================ */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const scriptRoot = resolve(here, '..')

function argOf(name, fallback) {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? resolve(hit.slice(name.length + 3)) : resolve(fallback)
}

const layout = {
  'bz Reader': {
    root: argOf('reader', scriptRoot),
    entitlement: 'src/data/entitlement.ts',
    revoked: 'src/data/revoked.ts',
    clock: 'src/data/trusted-clock.ts',
    builtin: 'src/data/revoked-builtin.ts',
    settings: 'src/shell/render/settings.ts',
    checkedKey: 'settings.lic.checkedAt',
  },
  'bz Review': {
    root: argOf('review', process.env.BZ_REVIEW_ROOT ?? join(scriptRoot, '..', 'bz-review')),
    entitlement: 'src/data/entitlement.ts',
    revoked: 'src/data/revoked.ts',
    clock: 'src/data/trusted-clock.ts',
    builtin: 'src/data/revoked-builtin.ts',
    settings: 'src/review/settings-schema.ts',
    checkedKey: 'settings.lic.checkedAt',
  },
  'bz Bill': {
    root: argOf('bill', process.env.BZ_BILL_ROOT ?? join(scriptRoot, '..', 'bz-bill')),
    entitlement: 'src/license/entitlement.ts',
    revoked: 'src/license/revoked.ts',
    clock: 'src/license/trusted-clock.ts',
    builtin: 'src/license/revoked-builtin.ts',
    settings: 'src/ui/settings-tab.ts',
    checkedKey: 'settings.license.checkedAt',
  },
}

const problems = []

function read(path) {
  return readFileSync(path, 'utf8')
}

/** 取 activateLicense 函数体：别让别的函数里的同名调用混进来 */
function activationBody(src) {
  const start = src.indexOf('export async function activateLicense')
  if (start < 0) return ''
  const tail = src.slice(start + 10)
  const end = tail.indexOf('\nexport ')
  return end < 0 ? tail : tail.slice(0, end)
}

for (const [name, t] of Object.entries(layout)) {
  const fail = (label) => problems.push(`${name} · ${label}`)
  const files = Object.fromEntries(
    Object.entries(t)
      .filter(([k]) => !['root', 'checkedKey'].includes(k))
      .map(([k, rel]) => [k, join(t.root, rel)]),
  )

  const missing = Object.entries(files).filter(([, p]) => !existsSync(p))
  if (missing.length) {
    for (const [k, p] of missing) fail(`缺少 ${k}（${p}）`)
    continue
  }

  const ent = read(files.entitlement)
  const rev = read(files.revoked)
  const clock = read(files.clock)
  const settings = read(files.settings)
  const builtin = read(files.builtin)

  const body = activationBody(ent)
  if (!body) {
    fail('entitlement 里找不到 activateLicense')
  } else {
    const deadAt = body.indexOf('revokedCode(')
    const verifyAt = body.indexOf('verifyLicense(')
    if (deadAt < 0 || verifyAt < 0 || deadAt > verifyAt) {
      fail('激活顺序不是「本地判死 → 验签」')
    }
    if (!/checkRevoked\(/.test(body)) fail('激活没有联网核名单')
  }

  if (!/builtinRevokedHit\(/.test(ent)) fail('entitlement 没接内置停用名单')
  if (!rev.includes('setRevokedBackend')) fail('停用标记没有正式数据后端（只写 localStorage）')
  if (!rev.includes('revokedLastFailure')) fail('名单下载没记录失败原因（断网 / 源不可达）')
  if (!rev.includes('signIds') || !rev.includes('signHashes')) {
    fail('名单验签没按原文数组（signIds / signHashes）')
  }
  if (!/REVOKED_ACTIVATE_TIMEOUT_MS\s*=\s*8_000/.test(rev)) {
    fail('激活等名单超时不是 8 秒')
  }
  if (!/REVOKED_CHECK_GAP_MS\s*=\s*24 \* 60 \* 60 \* 1000/.test(rev)) {
    fail('自动核对间隔不是 24 小时')
  }
  if (!/CLOCK_MAX_AHEAD_MS\s*=\s*90 \* 24 \* 60 \* 60 \* 1000/.test(clock)) {
    fail('可信时钟上限不是 90 天')
  }
  if (!/witnessed/.test(clock) || !/serverAt/.test(clock)) {
    fail('可信时钟没有脏锚点自愈')
  }

  /* 内置名单必须是 docs/revoked.json 的快照，否则封禁不随版本下发 */
  const docPath = join(t.root, 'docs', 'revoked.json')
  if (!existsSync(docPath)) {
    fail('缺少 docs/revoked.json')
  } else {
    try {
      const doc = JSON.parse(read(docPath))
      const at = /BUILTIN_REVOKED_UPDATED_AT\s*=\s*(\d+)/.exec(builtin)
      if (!at || Number(at[1]) !== Number(doc.updatedAt)) {
        fail('内置名单版本号与 docs/revoked.json 不一致（跑 npm run gen:revoked）')
      }
      for (const id of doc.ids ?? []) {
        const clean = String(id).trim().toUpperCase()
        if (!builtin.includes(`'${clean}'`)) {
          fail(`内置名单漏了 ${clean}（跑 npm run gen:revoked）`)
        }
      }
    } catch {
      fail('docs/revoked.json 不是合法 JSON')
    }
  }

  if (!settings.includes(t.checkedKey)) fail('设置页没显示上次核对时间')
  if (!settings.includes('revokedLastFailure')) fail('设置页没显示核对失败原因')
  if (!settings.includes('settings.lic.retry') && !settings.includes('settings.license.retry')) {
    fail('设置页失败时没有重试按钮')
  }
}

if (problems.length === 0) {
  console.log('✓ 三边授权核心一致：顺序 / 联网门 / 验签 / 时钟 / 内置名单 / 设置页')
  process.exit(0)
}

console.error(`✗ 三边授权核心有 ${problems.length} 处不一致：`)
for (const p of problems) console.error(`  · ${p}`)
process.exit(1)
