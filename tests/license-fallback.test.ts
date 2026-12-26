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
  confirmActive: vi.fn(),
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
    applyOnlineActivation: (...args: unknown[]) => m.applyLocal(...args),
    activateLicense: (...args: unknown[]) => m.legacyActivate(...args),
    confirmLicenseActiveByServer: (...args: unknown[]) => m.confirmActive(...args),
  };
});

import { makeApp, makePlugin } from './helpers/plugin-harness';

/** 允许离线首次激活的策略缓存（2026-12-27 起：是否退回本地备用由策略开关决定）。 */
const OFFLINE_OK_POLICY = {
  version: 3,
  requireOnlineActivation: false,
  offlineGraceDays: 0,
  enforceRevocation: true,
  announcementsEnabled: true,
  backfillEnabled: true,
  checkIntervalHours: 6,
  minPluginVersion: '',
};

function make(): any {
  const plugin = makePlugin(makeApp());
  plugin.manifest = { version: '1.9.1' };
  plugin.saveData = vi.fn(async () => undefined);
  /* 现有「退回旧路」用例都按「策略允许离线首次激活」的前提来测；
     要求必须联网 / 没有策略缓存的边界另起 describe。 */
  plugin.cfg.licensePolicy = { ...OFFLINE_OK_POLICY };
  return plugin;
}

beforeEach(() => {
  for (const fn of [m.activateOnline, m.backfillOnline, m.checkOnline, m.deactivateOnline, m.applyLocal, m.legacyActivate, m.confirmActive, m.refreshConfig]) {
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
    expect(m.confirmActive).not.toHaveBeenCalled();
    expect(plugin.cfg.licenseLastCheckAt).toBe(0);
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
    expect(m.confirmActive).toHaveBeenCalledOnce();
    expect(plugin.cfg.licenseLastCheckAt).toBeGreaterThan(0);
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

describe('在线流程可用 → 绝不掺备用方案', () => {
  it('在线激活成功：只走在线 → 本地复核，不碰旧本地激活 / 配置刷新', async () => {
    m.activateOnline.mockResolvedValue({ ok: true, status: 'active' });
    m.applyLocal.mockResolvedValue({ ok: true, message: '已激活' });
    const plugin = make();

    const res = await plugin.activateLicense('BZR2.online.code');

    expect(res.ok).toBe(true);
    expect(m.activateOnline).toHaveBeenCalledOnce();
    expect(m.backfillOnline).not.toHaveBeenCalled();
    expect(m.applyLocal).toHaveBeenCalledWith('BZR2.online.code');
    expect(m.confirmActive).toHaveBeenCalledOnce();
    expect(m.legacyActivate).not.toHaveBeenCalled();
    expect(m.refreshConfig).not.toHaveBeenCalled();
    expect(plugin.cfg.licenseLastCheckAt).toBeGreaterThan(0);
  });

  it('服务端返回 code_not_found → 在线 backfill 成功，仍然不走旧本地激活', async () => {
    m.activateOnline.mockResolvedValue({ ok: false, error: 'code_not_found' });
    m.backfillOnline.mockResolvedValue({ ok: true, status: 'active' });
    m.applyLocal.mockResolvedValue({ ok: true, message: '已激活' });
    const plugin = make();

    const res = await plugin.activateLicense('BZR2.old.code');

    expect(res.ok).toBe(true);
    expect(m.backfillOnline).toHaveBeenCalledOnce();
    expect(m.applyLocal).toHaveBeenCalledWith('BZR2.old.code');
    expect(m.legacyActivate).not.toHaveBeenCalled();
    expect(m.refreshConfig).not.toHaveBeenCalled();
  });

  it('服务端明确 code_not_found 但 backfill 网络失败 → 直接失败，不退回旧本地激活', async () => {
    m.activateOnline.mockResolvedValue({ ok: false, error: 'code_not_found' });
    m.backfillOnline.mockResolvedValue({ ok: false, error: 'offline' });
    m.legacyActivate.mockResolvedValue({ ok: true, message: 'legacy' });
    const plugin = make();

    const res = await plugin.activateLicense('BZR2.old.code');

    expect(res.ok).toBe(false);
    expect(res.message).toContain('联网');
    expect(m.legacyActivate).not.toHaveBeenCalled();
    expect(m.applyLocal).not.toHaveBeenCalled();
    /* 初始 /v1/activate 已经连上服务端，不是「服务器连不上」 */
    expect(m.refreshConfig).not.toHaveBeenCalled();
  });

  it('换地址重试后拿到 code_not_found → 同样走在线 backfill，不退回旧本地激活', async () => {
    m.activateOnline
      .mockResolvedValueOnce({ ok: false, error: 'offline' })
      .mockResolvedValueOnce({ ok: false, error: 'code_not_found' });
    m.refreshConfig.mockResolvedValue({ ok: true, apiBase: 'https://new.example/lic' });
    m.backfillOnline.mockResolvedValue({ ok: true, status: 'active' });
    m.applyLocal.mockResolvedValue({ ok: true, message: '已激活' });
    const plugin = make();

    const res = await plugin.activateLicense('BZR2.old.code');

    expect(res.ok).toBe(true);
    expect(m.activateOnline).toHaveBeenCalledTimes(2);
    expect(m.backfillOnline).toHaveBeenCalledOnce();
    expect(m.legacyActivate).not.toHaveBeenCalled();
  });

  it('在线激活成功但本地签名复核失败 → 返回本地失败，不退回旧本地激活', async () => {
    m.activateOnline.mockResolvedValue({ ok: true, status: 'active' });
    m.applyLocal.mockResolvedValue({ ok: false, message: '激活码验签失败：内容或签名被改过。' });
    const plugin = make();

    const res = await plugin.activateLicense('BZR2.tampered');

    expect(res.ok).toBe(false);
    expect(m.legacyActivate).not.toHaveBeenCalled();
    expect(m.confirmActive).not.toHaveBeenCalled();
    expect(plugin.cfg.licenseLastCheckAt).toBe(0);
  });

  it('备用本地激活不写在线核对时间、不叠加缓存的服务端策略', async () => {
    m.activateOnline.mockResolvedValue({ ok: false, error: 'offline' });
    m.refreshConfig.mockResolvedValue({ ok: false, apiBase: 'https://baizai.xyz/lic' });
    m.legacyActivate.mockResolvedValue({ ok: true, message: '已激活' });
    const plugin = make();
    plugin.applyMinVersionPolicy = vi.fn();
    plugin.applyOfflinePolicy = vi.fn();

    const res = await plugin.activateLicense('BZR2.old.code');

    expect(res.ok).toBe(true);
    expect(plugin.cfg.licenseLastCheckAt).toBe(0);
    expect(plugin.applyMinVersionPolicy).not.toHaveBeenCalled();
    expect(plugin.applyOfflinePolicy).not.toHaveBeenCalled();
  });
});

/* ============================================================
 * 2026-12-27：requireOnlineActivation 真的生效
 *
 * 服务端策略「首次激活必须联网」以前只存不用，插件连不上也退回本地激活。
 * 现在：缓存策略为 true（或从未拿到过策略，默认同服务端默认 = true）时，
 * 在线接口不可达直接失败；只有策略明确为 false 才允许退回旧版本地激活。
 * ============================================================ */
describe('requireOnlineActivation 生效：必须联网的码不走本地备用', () => {
  it('缓存策略要求必须联网 → 在线不可达时不走旧路，提示需要联网', async () => {
    m.activateOnline.mockResolvedValue({ ok: false, error: 'offline' });
    m.refreshConfig.mockResolvedValue({ ok: false, apiBase: 'https://baizai.xyz/lic' });
    m.legacyActivate.mockResolvedValue({ ok: true, message: 'legacy' });
    const plugin = make();
    plugin.cfg.licensePolicy = { ...OFFLINE_OK_POLICY, requireOnlineActivation: true };

    const res = await plugin.activateLicense('BZR2.old.code');

    expect(res.ok).toBe(false);
    expect(res.message).toContain('联网');
    expect(m.legacyActivate).not.toHaveBeenCalled();
    expect(plugin.flushCfg).not.toHaveBeenCalled();
  });

  it('从未拿到过策略（无缓存）→ 默认按必须联网处理', async () => {
    m.activateOnline.mockResolvedValue({ ok: false, error: 'timeout' });
    m.refreshConfig.mockResolvedValue({ ok: false, apiBase: 'https://baizai.xyz/lic' });
    m.legacyActivate.mockResolvedValue({ ok: true, message: 'legacy' });
    const plugin = make();
    plugin.cfg.licensePolicy = null;

    const res = await plugin.activateLicense('BZR2.old.code');

    expect(res.ok).toBe(false);
    expect(m.legacyActivate).not.toHaveBeenCalled();
  });

  it('策略要求联网、换地址重试仍不可达 → 不走旧路', async () => {
    m.activateOnline.mockResolvedValue({ ok: false, error: 'server_error' });
    m.refreshConfig.mockResolvedValue({ ok: true, apiBase: 'https://new.example/lic' });
    m.legacyActivate.mockResolvedValue({ ok: true, message: 'legacy' });
    const plugin = make();
    plugin.cfg.licensePolicy = { ...OFFLINE_OK_POLICY, requireOnlineActivation: true };

    const res = await plugin.activateLicense('BZR2.old.code');

    expect(res.ok).toBe(false);
    expect(m.activateOnline).toHaveBeenCalledTimes(2);
    expect(m.legacyActivate).not.toHaveBeenCalled();
  });
});

/* ============================================================
 * 2026-12-27：enforceRevocation=false 时激活不判停用（服务端旧版兜底）
 *
 * 服务端 /v1/activate 旧版不看这个开关；插件按响应里带的 policy 判断：
 * 策略明确关闭「封禁立即降级」时，403 revoked 不再当停用处理。
 * ============================================================ */
describe('enforceRevocation 关闭：激活不判停用', () => {
  it('响应策略 enforceRevocation=false → 不按停用处理，继续在线复核激活', async () => {
    m.activateOnline.mockResolvedValue({
      ok: false,
      error: 'revoked',
      revoked: true,
      status: 'revoked',
      codeId: 'BZR-TEST-11',
      policy: { ...OFFLINE_OK_POLICY, enforceRevocation: false },
    });
    m.applyLocal.mockResolvedValue({ ok: true, message: '已激活' });
    const plugin = make();

    const res = await plugin.activateLicense('BZR2.code');

    expect(res.ok).toBe(true);
    expect(res.revoked).toBeUndefined();
    expect(m.legacyActivate).not.toHaveBeenCalled();
    expect(m.applyLocal).toHaveBeenCalledWith('BZR2.code');
    expect(m.confirmActive).toHaveBeenCalledOnce();
  });

  it('响应策略 enforceRevocation=true（默认）→ 停用照常拦', async () => {
    m.activateOnline.mockResolvedValue({
      ok: false,
      error: 'revoked',
      revoked: true,
      status: 'revoked',
      policy: { ...OFFLINE_OK_POLICY, enforceRevocation: true },
    });
    const plugin = make();

    const res = await plugin.activateLicense('BZR2.code');

    expect(res.ok).toBe(false);
    expect(res.revoked).toBe(true);
    expect(m.applyLocal).not.toHaveBeenCalled();
  });
});