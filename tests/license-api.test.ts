import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => [] as Array<{ url: string; method?: string }>);

vi.mock('obsidian', () => ({
  Platform: { isMobile: false, isPhone: false, isDesktop: true, isMacOS: false, isWin: true },
  apiVersion: '1.9.1',
  requestUrl: vi.fn(async (opts: { url: string; method?: string }) => {
    calls.push({ url: opts.url, method: opts.method });
    return { status: 200, text: '{"ok":true,"status":"active"}', json: { ok: true, status: 'active' } };
  }),
}));

import { requestUrl } from 'obsidian';
import { activateOnline, checkOnline, deactivateOnline, licenseApiMeta } from '../src/data/license-api';
import { DEFAULT_LICENSE_API_BASE, _resetLicenseConfigForTests, setLicenseApiBase } from '../src/data/license-config';

/* ============================================================
 * 在线授权接口地址（tests/license-api.test.ts）
 *
 * 地址不写死：每次请求从 license-config 取；默认 baizai.xyz/lic，
 * 在线配置换过就走新地址，非法地址退回默认。
 * ============================================================ */

beforeEach(() => {
  calls.length = 0;
  _resetLicenseConfigForTests();
});

describe('在线授权接口地址', () => {
  it('默认请求 https://baizai.xyz/lic/v1/*', async () => {
    await activateOnline('BZR2.a.b', licenseApiMeta('install-1', '1.9.1'));
    expect(calls[0]).toEqual({ url: `${DEFAULT_LICENSE_API_BASE}/v1/activate`, method: 'POST' });
  });

  it('在线换了地址后，激活 / 核对 / 注销全部走新地址', async () => {
    setLicenseApiBase('https://new.example/lic/');
    const meta = licenseApiMeta('install-1', '1.9.1');
    await activateOnline('code', meta);
    await checkOnline('code', meta);
    await deactivateOnline('code', meta);
    expect(calls.map((c) => c.url)).toEqual([
      'https://new.example/lic/v1/activate',
      'https://new.example/lic/v1/check',
      'https://new.example/lic/v1/deactivate',
    ]);
  });

  it('非法地址（http / 乱写）自动退回默认地址', async () => {
    setLicenseApiBase('http://evil.example');
    await checkOnline('code', licenseApiMeta('install-1', '1.9.1'));
    expect(calls[0].url).toBe(`${DEFAULT_LICENSE_API_BASE}/v1/check`);
  });

  it('200 坏响应（缺 ok:true / 非 JSON）按 server_error，不冒充服务端成功结论', async () => {
    const req = vi.mocked(requestUrl);
    const meta = licenseApiMeta('install-1', '1.9.1');
    req.mockResolvedValueOnce({ status: 200, text: '{}', json: {} } as never);
    expect(await activateOnline('code', meta)).toMatchObject({ ok: false, error: 'server_error' });

    req.mockResolvedValueOnce({
      status: 200,
      text: '<html>proxy</html>',
      get json(): never {
        throw new Error('not json');
      },
    } as never);
    expect(await checkOnline('code', meta)).toMatchObject({ ok: false, error: 'server_error' });
  });

  it('200 + ok:true 才是成功；HTTP 403 的 revoked 仍透传业务错误', async () => {
    const req = vi.mocked(requestUrl);
    const meta = licenseApiMeta('install-1', '1.9.1');
    req.mockResolvedValueOnce({
      status: 403,
      text: '{"ok":false,"error":"revoked","status":"revoked"}',
      json: { ok: false, error: 'revoked', status: 'revoked' },
    } as never);
    expect(await activateOnline('code', meta)).toMatchObject({
      ok: false,
      error: 'revoked',
      status: 'revoked',
    });
  });

  it('策略字段 requireOnlineActivation 会被解析（缺省按 true = 必须联网）', async () => {
    const req = vi.mocked(requestUrl);
    const meta = licenseApiMeta('install-1', '1.9.1');
    req.mockResolvedValueOnce({
      status: 403,
      text: '{}',
      json: {
        ok: false,
        error: 'revoked',
        status: 'revoked',
        policy: { version: 3, requireOnlineActivation: false, enforceRevocation: false },
      },
    } as never);
    const r = await activateOnline('code', meta);
    expect(r.policy?.requireOnlineActivation).toBe(false);
    expect(r.policy?.enforceRevocation).toBe(false);

    req.mockResolvedValueOnce({
      status: 200,
      text: '{}',
      json: { ok: true, status: 'active', policy: { version: 3 } },
    } as never);
    const d = await checkOnline('code', meta);
    expect(d.policy?.requireOnlineActivation).toBe(true);
  });
});