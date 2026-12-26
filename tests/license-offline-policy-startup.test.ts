import { beforeEach, describe, expect, it, vi } from 'vitest';

/* ============================================================
 * 离线宽限启动行为（tests/license-offline-policy-startup.test.ts）
 *
 * 2026-12-27：offlineGraceDays = -1（每次启动必须联网）以前在 onload
 * 就用缓存策略把付费功能锁住，等 1.5 秒后在线核对成功才解锁——每次
 * 启动都先闪一下基础版。现在启动瞬间（startup）先沿用上次状态，由
 * 联网核对结果决定：成功保持解锁，不可达才锁。
 * 正数的「离线宽限 N 天」超期仍要立刻锁，不受启动宽限影响。
 * ============================================================ */

const m = vi.hoisted(() => ({
  blocked: false,
  state: { license: 'BZR2.demo.code' } as Record<string, unknown>,
}));

vi.mock('obsidian', async () => await import('./helpers/obsidian-stub'));

vi.mock('../src/data/entitlement', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../src/data/entitlement')>();
  return {
    ...orig,
    entitlement: () => ({ ...m.state, offlineBlock: m.blocked }),
    setOfflinePolicyBlock: (blocked: boolean) => {
      m.blocked = Boolean(blocked);
    },
    setMinVersionBlock: () => undefined,
  };
});

import { makeApp, makePlugin } from './helpers/plugin-harness';

const POLICY = {
  version: 3,
  requireOnlineActivation: false,
  offlineGraceDays: -1,
  enforceRevocation: true,
  announcementsEnabled: true,
  backfillEnabled: true,
  checkIntervalHours: 6,
  minPluginVersion: '',
};

function make(policy: Record<string, unknown> | null = POLICY, lastCheckAt = 0): any {
  const plugin = makePlugin(makeApp());
  plugin.manifest = { version: '1.9.1' };
  plugin.cfg.licensePolicy = policy;
  plugin.cfg.licenseLastCheckAt = lastCheckAt;
  return plugin;
}

beforeEach(() => {
  m.blocked = false;
  m.state = { license: 'BZR2.demo.code' };
});

describe('offlineGraceDays = -1：启动首屏不闪基础版', () => {
  it('启动时（startup）不立即锁，等联网核对结果', () => {
    const plugin = make();
    expect(plugin.applyOfflinePolicy(Date.now(), { startup: true })).toBe(false);
    expect(m.blocked).toBe(false);
  });

  it('联网核对失败后（非 startup）按 -1 锁死', () => {
    const plugin = make();
    expect(plugin.applyOfflinePolicy()).toBe(true);
    expect(m.blocked).toBe(true);
  });
});

describe('offlineGraceDays = N 天：超期照常立即锁', () => {
  it('启动时已超过宽限天数 → 立即锁', () => {
    const plugin = make({ ...POLICY, offlineGraceDays: 7 }, Date.now() - 8 * 86400000);
    expect(plugin.applyOfflinePolicy(Date.now(), { startup: true })).toBe(true);
    expect(m.blocked).toBe(true);
  });

  it('宽限内启动 → 不锁', () => {
    const plugin = make({ ...POLICY, offlineGraceDays: 7 }, Date.now() - 86400000);
    expect(plugin.applyOfflinePolicy(Date.now(), { startup: true })).toBe(false);
    expect(m.blocked).toBe(false);
  });

  it('从没成功核对过（last=0）→ 立即锁', () => {
    const plugin = make({ ...POLICY, offlineGraceDays: 7 }, 0);
    expect(plugin.applyOfflinePolicy(Date.now(), { startup: true })).toBe(true);
    expect(m.blocked).toBe(true);
  });
});