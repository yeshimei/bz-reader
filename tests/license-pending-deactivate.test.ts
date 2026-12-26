import { beforeEach, describe, expect, it, vi } from 'vitest';

/* ============================================================
 * 离线清除授权后的设备名额释放（tests/license-pending-deactivate.test.ts）
 *
 * 2026-12-26 review：清除本机授权时如果断网 / 服务不可达，deactivate 请求失败后
 * 原先不会重试，服务端名额一直占着。现在失败先落 pending，下次启动再补发；
 * 成功（或服务端明确业务拒绝）后清掉。
 * ============================================================ */

const m = vi.hoisted(() => ({
  activateOnline: vi.fn(),
  backfillOnline: vi.fn(),
  checkOnline: vi.fn(),
  deactivateOnline: vi.fn(),
  base: 'https://baizai.xyz/lic',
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
  refreshLicenseApiConfig: vi.fn(async () => ({ ok: false, apiBase: m.base })),
  setLicenseApiBase: (base: unknown) => {
    m.base = typeof base === 'string' && base ? base : 'https://baizai.xyz/lic';
    return m.base;
  },
}));

import { makeApp, makePlugin } from './helpers/plugin-harness';

function make(): any {
  const plugin = makePlugin(makeApp());
  plugin.manifest = { version: '1.9.1' };
  plugin.saveData = vi.fn(async () => undefined);
  return plugin;
}

beforeEach(() => {
  m.deactivateOnline.mockReset();
  m.base = 'https://baizai.xyz/lic';
});

describe('清除授权后的待释放设备名额', () => {
  it('离线失败保留 pending，联网补发成功后清掉', async () => {
    const plugin = make();
    plugin.queuePendingDeactivate('BZR2.pending.code', 'install-old');
    expect(plugin.cfg.licensePendingDeactivate).toEqual([
      { code: 'BZR2.pending.code', installId: 'install-old' },
    ]);

    m.deactivateOnline.mockResolvedValueOnce({ ok: false, error: 'offline' });
    await plugin.flushPendingDeactivate();
    expect(m.deactivateOnline).toHaveBeenCalledWith(
      'BZR2.pending.code',
      expect.objectContaining({ installId: 'install-old' }),
    );
    expect(plugin.cfg.licensePendingDeactivate).toHaveLength(1);

    m.deactivateOnline.mockResolvedValueOnce({ ok: true });
    await plugin.flushPendingDeactivate();
    expect(plugin.cfg.licensePendingDeactivate).toEqual([]);
    expect(plugin.flushCfg).toHaveBeenCalled();
  });

  it('服务端明确业务拒绝（非接口不可用）也移除，避免无限重试', async () => {
    const plugin = make();
    plugin.queuePendingDeactivate('BZR2.bad.code', 'install-old');
    m.deactivateOnline.mockResolvedValueOnce({ ok: false, error: 'invalid_code' });

    await plugin.flushPendingDeactivate();

    expect(plugin.cfg.licensePendingDeactivate).toEqual([]);
  });

  it('同一条 pending 不重复排队，最多保留最近 5 条', async () => {
    const plugin = make();
    for (let i = 0; i < 7; i += 1) plugin.queuePendingDeactivate(`BZR2.code.${i}`, 'install-old');
    plugin.queuePendingDeactivate('BZR2.code.6', 'install-old');

    const list = plugin.cfg.licensePendingDeactivate;
    expect(list).toHaveLength(5);
    expect(list[list.length - 1]).toEqual({ code: 'BZR2.code.6', installId: 'install-old' });
    expect(list.filter((x: { code: string }) => x.code === 'BZR2.code.6')).toHaveLength(1);
  });
});