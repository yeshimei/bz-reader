import { beforeEach, describe, expect, it, vi } from 'vitest';

/* ============================================================
 * 在线核对与停用降级（tests/license-recheck-online.test.ts）
 *
 * 2026-12-26 回归：服务端把码封了，手机点设置页「核对」没降基础版。
 * 两处原因：
 *   1. recheckRevoked() 以前只拉 GitHub / 码云停用名单，根本没问在线服务；
 *   2. reportLicenseCheck() 拿到 revoked 只调 noteRevoked()，没写
 *      data/revoked 的本地标记，entitlement() 判定的 revokedCode() 不变。
 * 这里锁住：在线核对优先、命中要 markRevoked、正常要清标记、接口不可达才退回旧名单。
 * ============================================================ */

const m = vi.hoisted(() => ({
  activateOnline: vi.fn(),
  backfillOnline: vi.fn(),
  checkOnline: vi.fn(),
  deactivateOnline: vi.fn(),
  refreshConfig: vi.fn(),
  markRevoked: vi.fn(),
  clearRevoked: vi.fn(),
  refreshRevoked: vi.fn(),
  revokedLastFailure: vi.fn(),
  noteRevoked: vi.fn(),
  clearRevokedMark: vi.fn(),
  base: 'https://baizai.xyz/lic',
  entitlementState: {
    license: 'BZR2.eyJ2IjoyLCJpZCI6IkJaUi1URVNULTExIn0.sig',
    licenseId: 'BZR-TEST-11',
    installId: 'install-test',
  } as Record<string, unknown>,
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

vi.mock('../src/data/revoked', () => ({
  markRevoked: m.markRevoked,
  clearRevoked: m.clearRevoked,
  refreshRevoked: m.refreshRevoked,
  revokedLastFailure: m.revokedLastFailure,
  setRevokedBackend: vi.fn(),
}));

vi.mock('../src/data/entitlement', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../src/data/entitlement')>();
  return {
    ...orig,
    entitlement: () => m.entitlementState,
    noteRevoked: m.noteRevoked,
    clearRevokedMark: m.clearRevokedMark,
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
  for (const fn of [
    m.activateOnline,
    m.backfillOnline,
    m.checkOnline,
    m.deactivateOnline,
    m.refreshConfig,
    m.markRevoked,
    m.clearRevoked,
    m.refreshRevoked,
    m.revokedLastFailure,
    m.noteRevoked,
    m.clearRevokedMark,
  ]) {
    fn.mockReset();
  }
  m.base = 'https://baizai.xyz/lic';
  m.entitlementState = {
    license: 'BZR2.eyJ2IjoyLCJpZCI6IkJaUi1URVNULTExIn0.sig',
    licenseId: 'BZR-TEST-11',
    installId: 'install-test',
  };
  m.revokedLastFailure.mockReturnValue(null);
  m.refreshConfig.mockResolvedValue({ ok: false, apiBase: 'https://baizai.xyz/lic' });
});

describe('服务端判停用 → 写本地停用标记（真降级）', () => {
  it('reportLicenseCheck 收到 revoked：markRevoked + noteRevoked + 提示', async () => {
    m.checkOnline.mockResolvedValue({
      ok: true,
      known: true,
      status: 'revoked',
      revoked: true,
      codeId: 'BZR-TEST-11',
      serverTime: '2026-12-26T12:42:02Z',
    });
    const plugin = make();

    const res = await plugin.reportLicenseCheck();

    expect(res).toBe('hit');
    expect(m.markRevoked).toHaveBeenCalledWith(
      m.entitlementState.license,
      Date.parse('2026-12-26T12:42:02Z'),
    );
    expect(m.noteRevoked).toHaveBeenCalled();
    expect(plugin.flushCfg).toHaveBeenCalled();
  });

  it('reportLicenseCheck 收到正常：清掉本地停用标记并记核对时间', async () => {
    m.checkOnline.mockResolvedValue({ ok: true, known: true, status: 'active', revoked: false });
    const plugin = make();

    const res = await plugin.reportLicenseCheck();

    expect(res).toBe('clear');
    expect(m.markRevoked).not.toHaveBeenCalled();
    expect(m.clearRevoked).toHaveBeenCalled();
    expect(m.clearRevokedMark).toHaveBeenCalled();
    expect(plugin.cfg.licenseLastCheckAt).toBeGreaterThan(0);
  });
});

describe('设置页「核对」先问在线服务', () => {
  it('服务端封禁后点核对：返回 hit、markRevoked，不必再走旧停用名单', async () => {
    m.checkOnline.mockResolvedValue({
      ok: true,
      known: true,
      status: 'revoked',
      revoked: true,
      codeId: 'BZR-TEST-11',
      serverTime: '2026-12-26T12:42:02Z',
    });
    const plugin = make();

    const res = await plugin.recheckRevoked();

    expect(res).toBe('hit');
    expect(m.checkOnline).toHaveBeenCalledOnce();
    expect(m.markRevoked).toHaveBeenCalledOnce();
    expect(m.refreshRevoked).not.toHaveBeenCalled();
  });

  it('服务端确认正常：返回 clear、清本地标记，不拉旧名单', async () => {
    m.checkOnline.mockResolvedValue({ ok: true, known: true, status: 'active', revoked: false });
    const plugin = make();

    const res = await plugin.recheckRevoked();

    expect(res).toBe('clear');
    expect(m.clearRevoked).toHaveBeenCalled();
    expect(m.clearRevokedMark).toHaveBeenCalled();
    expect(m.refreshRevoked).not.toHaveBeenCalled();
  });

  it('在线接口不可达（断网）→ 才退回拉 GitHub / 码云停用名单', async () => {
    m.checkOnline.mockResolvedValue({ ok: false, error: 'offline' });
    m.refreshRevoked.mockResolvedValue('unknown');
    const plugin = make();

    const res = await plugin.recheckRevoked();

    expect(res).toBe('unknown');
    expect(m.checkOnline).toHaveBeenCalledOnce();
    expect(m.refreshRevoked).toHaveBeenCalledWith(m.entitlementState.license, { force: true });
    expect(m.markRevoked).not.toHaveBeenCalled();
  });

  it('在线接口超时 → 同样退回旧名单，旧名单命中也能降级', async () => {
    m.checkOnline.mockResolvedValue({ ok: false, error: 'timeout' });
    m.refreshRevoked.mockResolvedValue('hit');
    const plugin = make();

    const res = await plugin.recheckRevoked();

    expect(res).toBe('hit');
    expect(m.refreshRevoked).toHaveBeenCalledOnce();
    expect(m.noteRevoked).toHaveBeenCalled();
  });

  it('在线接口 5xx → 先拉在线配置，地址没换就退回旧名单', async () => {
    m.checkOnline.mockResolvedValue({ ok: false, error: 'server_error' });
    m.refreshConfig.mockResolvedValue({ ok: false, apiBase: 'https://baizai.xyz/lic' });
    m.refreshRevoked.mockResolvedValue('unknown');
    const plugin = make();

    const res = await plugin.recheckRevoked();

    expect(res).toBe('unknown');
    expect(m.refreshConfig).toHaveBeenCalledWith(expect.objectContaining({ gapMs: 0 }));
    expect(m.refreshRevoked).toHaveBeenCalledOnce();
  });

  it('地址换过 → 按新地址重试 check 并拿到停用结论', async () => {
    m.checkOnline
      .mockResolvedValueOnce({ ok: false, error: 'offline' })
      .mockResolvedValueOnce({
        ok: true,
        known: true,
        status: 'revoked',
        revoked: true,
        serverTime: '2026-12-26T12:42:02Z',
      });
    m.refreshConfig.mockResolvedValue({ ok: true, apiBase: 'https://new.example/lic' });
    const plugin = make();

    const res = await plugin.recheckRevoked();

    expect(res).toBe('hit');
    expect(m.checkOnline).toHaveBeenCalledTimes(2);
    expect(m.markRevoked).toHaveBeenCalledOnce();
    expect(m.refreshRevoked).not.toHaveBeenCalled();
  });
});