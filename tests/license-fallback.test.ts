import { beforeEach, describe, expect, it, vi } from 'vitest';

/* ============================================================
 * 激活时的「旧路退路」（tests/license-fallback.test.ts）
 *
 * 2026-12-24 定：在线授权接口不可用（断网 / 超时 / 5xx / 地址失效）时：
 *   1. 先拉一次在线地址配置，地址换过就按新地址重试一次；
 *   2. 还不行就退回旧版本地激活（entitlement.activateLicense）。
 * 服务端给出的业务结论（停用、设备上限、格式…）不退回，直接生效。
 * ============================================================ */

const m = vi.hoisted(() => ({
  activateOnline: vi.fn(),
  backfillOnline: vi.fn(),
  checkOnline: vi.fn(),
  deactivateOnline: vi.fn(),
  applyLocal: vi.fn(),
  legacyActivate: vi.fn(),
  refreshConfig: vi.fn(),
  base: 'https://baizai.xyz/lic',
  entitlementState: { license: '', licenseId: '', installId: 'install-test' } as Record<string, unknown>,
}));

vi.mock('obsidian', async () => await import('./helpers/obsidian-stub'));

vi.mock('../src/data/license-api', () => ({
  activateOnline: m.activateOnline,
  backfillOnline: m.backfillOnline,
  checkOnline: m.checkOnline,
  deactivateOnline: m.deactivateOnline,
  licenseApiMeta: (installId: string, pluginVersion: string, vaultId = '', vaultLabel = '') => ({
    installId,
    vaultId,
    vaultLabel,
    platform: 'desktop',
    os: 'windows',
    pluginVersion,
    obsidianVersion: '1.9.1',
    locale: '',
    tz: '',
  }),
}));

vi.mock('../src/data/license-config', () => ({
  DEFAULT_LICENSE_API_BASE: 'https://baizai.xyz/lic',
  LICENSE_CONFIG_TTL_MS: 24 * 60 * 60 * 1000,
  currentLicenseApiBase: () => m.base,
  refreshLicenseApiConfig: m.refreshConfig,
  setLicenseApiBase: (base: unknown) => {
    m.base = typeof base === 'string' && base ? base : 'https://baizai.xyz/lic';
    return m.base;
  },
}));

vi.mock('../src/data/entitlement', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../src/data/entitlement')>();
  return {
    ...orig,
    entitlement: () => m.entitlementState,
    activateLicenseLocal: (...args: unknown[]) => m.applyLocal(...args),
    activateLicense: (...args: unknown[]) => m.legacyActivate(...args),
  };
});

import { makeApp, makePlugin } from './helpers/plugin-harness';

function make(): any {
  const plugin = makePlugin(makeApp());
  plugin.manifest = { version: '1.9.1' };
  plugin.saveData = vi.fn(async () => undefined);
  return plugin;
}

beforeEach(() => {
  for (const fn of [m.activateOnline, m.backfillOnline, m.checkOnline, m.deactivateOnline, m.applyLocal, m.legacyActivate, m.refreshConfig]) {
    fn.mockReset();
  }
  m.base = 'https://baizai.xyz/lic';
  m.entitlementState = { license: '', licenseId: '', installId: 'install-test' };
});

describe('在线接口不可用 → 退回旧版本地激活', () => {
  it('断网（offline）且地址没换 → 走本地验签 + 停用名单那条旧路', async () => {
    m.activateOnline.mockResolvedValue({ ok: false, error: 'offline' });
    m.refreshConfig.mockResolvedValue({ ok: false, apiBase: 'https://baizai.xyz/lic' });
    m.legacyActivate.mockResolvedValue({ ok: true, message: '已激活' });
    const plugin = make();

    const res = await plugin.activateLicense('BZR2.old.code');

    expect(res.ok).toBe(true);
    expect(m.legacyActivate).toHaveBeenCalledWith('BZR2.old.code');
    expect(m.applyLocal).not.toHaveBeenCalled();
    expect(plugin.flushCfg).toHaveBeenCalled();
  });

  it('超时（timeout）→ 同样退回旧路', async () => {
    m.activateOnline.mockResolvedValue({ ok: false, error: 'timeout' });
    m.refreshConfig.mockResolvedValue({ ok: false, apiBase: 'https://baizai.xyz/lic' });
    m.legacyActivate.mockResolvedValue({ ok: true, message: 'ok' });
    const plugin = make();

    const res = await plugin.activateLicense('BZR2.old.code');

    expect(res.ok).toBe(true);
    expect(m.legacyActivate).toHaveBeenCalledOnce();
  });

  it('5xx / 网关错误 → 同样退回旧路', async () => {
    m.activateOnline.mockResolvedValue({ ok: false, error: 'server_error' });
    m.refreshConfig.mockResolvedValue({ ok: false, apiBase: 'https://baizai.xyz/lic' });
    m.legacyActivate.mockResolvedValue({ ok: true, message: 'ok' });
    const plugin = make();
    expect((await plugin.activateLicense('BZR2.old.code')).ok).toBe(true);
    expect(m.legacyActivate).toHaveBeenCalledOnce();

    m.legacyActivate.mockClear();
    m.activateOnline.mockResolvedValue({ ok: false, error: 'http_404' });
    expect((await plugin.activateLicense('BZR2.old.code')).ok).toBe(true);
    expect(m.legacyActivate).toHaveBeenCalledOnce();
  });

  it('在线配置把地址换过了 → 按新地址重试一次，成功就不走旧路', async () => {
    m.activateOnline
      .mockResolvedValueOnce({ ok: false, error: 'offline' })
      .mockResolvedValueOnce({ ok: true, status: 'active' });
    m.refreshConfig.mockImplementation(async () => ({
      ok: true,
      apiBase: 'https://new.example/lic',
    }));
    m.applyLocal.mockResolvedValue({ ok: true, message: 'ok' });
    m.legacyActivate.mockResolvedValue({ ok: true, message: 'legacy' });
    const plugin = make();

    const res = await plugin.activateLicense('BZR2.new.code');

    expect(res.ok).toBe(true);
    expect(m.activateOnline).toHaveBeenCalledTimes(2);
    expect(m.legacyActivate).not.toHaveBeenCalled();
    expect(m.applyLocal).toHaveBeenCalledWith('BZR2.new.code');
    expect(m.refreshConfig).toHaveBeenCalledWith(expect.objectContaining({ gapMs: 0 }));
  });

  it('换了地址重试后仍不可用 → 还是退回旧路', async () => {
    m.activateOnline.mockResolvedValue({ ok: false, error: 'offline' });
    m.refreshConfig.mockResolvedValue({ ok: true, apiBase: 'https://new.example/lic' });
    m.legacyActivate.mockResolvedValue({ ok: true, message: 'legacy' });
    const plugin = make();

    const res = await plugin.activateLicense('BZR2.new.code');

    expect(res.ok).toBe(true);
    expect(m.activateOnline).toHaveBeenCalledTimes(2);
    expect(m.legacyActivate).toHaveBeenCalledWith('BZR2.new.code');
  });

  it('服务端明确说设备超限 → 不退回，直接报错', async () => {
    m.activateOnline.mockResolvedValue({ ok: false, error: 'max_activations', status: 'device_limit', maxAct: 3 });
    const plugin = make();

    const res = await plugin.activateLicense('BZR2.code');

    expect(res.ok).toBe(false);
    expect(res.message).toContain('3');
    expect(m.legacyActivate).not.toHaveBeenCalled();
    expect(m.refreshConfig).not.toHaveBeenCalled();
  });

  it('服务端明确判停用 → 不退回', async () => {
    m.activateOnline.mockResolvedValue({ ok: false, error: 'revoked', revoked: true, status: 'revoked' });
    const plugin = make();

    const res = await plugin.activateLicense('BZR2.code');

    expect(res.ok).toBe(false);
    expect(res.revoked).toBe(true);
    expect(m.legacyActivate).not.toHaveBeenCalled();
  });

  it('旧路也失败（比如停用名单拉不到）→ 原样返回旧路的提示', async () => {
    m.activateOnline.mockResolvedValue({ ok: false, error: 'offline' });
    m.refreshConfig.mockResolvedValue({ ok: false, apiBase: 'https://baizai.xyz/lic' });
    m.legacyActivate.mockResolvedValue({ ok: false, message: '首次激活需要联网核对一次' });
    const plugin = make();

    const res = await plugin.activateLicense('BZR2.code');

    expect(res).toEqual({ ok: false, message: '首次激活需要联网核对一次' });
    expect(plugin.flushCfg).not.toHaveBeenCalled();
  });
});