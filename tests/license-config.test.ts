import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_LICENSE_API_BASE,
  LICENSE_CONFIG_URLS,
  _resetLicenseConfigForTests,
  _setLicenseConfigHttpForTests,
  currentLicenseApiBase,
  normalizeApiBase,
  parseLicenseConfig,
  refreshLicenseApiConfig,
  setLicenseApiBase,
} from '../src/data/license-config';
import { _resetRemoteSourceForTests } from '../src/data/remote-source';

/* ============================================================
 * 授权验证地址在线配置（tests/license-config.test.ts）
 *
 * 默认 https://baizai.xyz/lic；作者改 docs/license.json 的 apiBase 就能在线换。
 * 这一份测地址规整、解析、三源取第一份合法内容、失败不覆盖旧值。
 * ============================================================ */

const GITHUB = 'https://raw.githubusercontent.com/yeshimei/bz-reader/master/docs/license.json';
const GITEE = 'https://gitee.com/ntbl/bz-reader/raw/master/docs/license.json';

beforeEach(() => {
  _resetLicenseConfigForTests();
  _resetRemoteSourceForTests();
});

describe('授权验证地址：规整与解析', () => {
  it('默认是 https://baizai.xyz/lic，三源按 GitHub → 反代 → 码云排', () => {
    expect(DEFAULT_LICENSE_API_BASE).toBe('https://baizai.xyz/lic');
    expect(currentLicenseApiBase()).toBe('https://baizai.xyz/lic');
    expect(LICENSE_CONFIG_URLS[0]).toBe(GITHUB);
    expect(LICENSE_CONFIG_URLS[2]).toBe(GITEE);
  });

  it('只接受 https，去掉末尾斜杠', () => {
    expect(normalizeApiBase('https://new.example/lic/')).toBe('https://new.example/lic');
    expect(normalizeApiBase('  https://new.example/lic///  ')).toBe('https://new.example/lic');
    expect(normalizeApiBase('http://new.example/lic')).toBe('');
    expect(normalizeApiBase('https://new.example/lic?x=1')).toBe('');
    expect(normalizeApiBase('not a url')).toBe('');
    expect(normalizeApiBase('')).toBe('');
    expect(normalizeApiBase(null)).toBe('');
  });

  it('setLicenseApiBase：不合法退回默认', () => {
    expect(setLicenseApiBase('https://new.example/lic/')).toBe('https://new.example/lic');
    expect(currentLicenseApiBase()).toBe('https://new.example/lic');
    expect(setLicenseApiBase('http://bad.example')).toBe(DEFAULT_LICENSE_API_BASE);
    expect(setLicenseApiBase('')).toBe(DEFAULT_LICENSE_API_BASE);
    expect(currentLicenseApiBase()).toBe(DEFAULT_LICENSE_API_BASE);
  });

  it('parseLicenseConfig 读 apiBase；坏 JSON / 非 https / 缺字段返回空串', () => {
    expect(parseLicenseConfig('{"apiBase":"https://new.example/lic"}')).toBe('https://new.example/lic');
    expect(parseLicenseConfig('{bad')).toBe('');
    expect(parseLicenseConfig('{"apiBase":"http://x.example"}')).toBe('');
    expect(parseLicenseConfig('{"other":1}')).toBe('');
    expect(parseLicenseConfig(null)).toBe('');
  });
});

describe('在线配置拉取', () => {
  it('GitHub 先给合法配置 → 直接用，不再问其他源', async () => {
    const calls: string[] = [];
    _setLicenseConfigHttpForTests(async (url) => {
      calls.push(url);
      return url.includes('raw.githubusercontent.com') ? '{"apiBase":"https://new.example/lic"}' : null;
    });
    const res = await refreshLicenseApiConfig({ now: 1000 });
    expect(res).toEqual({ ok: true, apiBase: 'https://new.example/lic' });
    expect(currentLicenseApiBase()).toBe('https://new.example/lic');
    expect(calls).toHaveLength(1);
  });

  it('GitHub 内容不合法 → 换下一条源，直到拿到合法配置', async () => {
    _setLicenseConfigHttpForTests(async (url) => {
      if (url.includes('raw.githubusercontent.com')) return '{"apiBase":"http://bad"}';
      if (url.includes('gh-proxy.com')) return null;
      return '{"apiBase":"https://gitee.example/lic/"}';
    });
    const res = await refreshLicenseApiConfig({ now: 1000 });
    expect(res.ok).toBe(true);
    expect(res.apiBase).toBe('https://gitee.example/lic');
    expect(currentLicenseApiBase()).toBe('https://gitee.example/lic');
  });

  it('三条源都拿不到 → ok=false，地址保持原样', async () => {
    setLicenseApiBase('https://keep.example/lic');
    _setLicenseConfigHttpForTests(async () => null);
    const res = await refreshLicenseApiConfig({ now: 1000 });
    expect(res).toEqual({ ok: false, apiBase: 'https://keep.example/lic' });
    expect(currentLicenseApiBase()).toBe('https://keep.example/lic');
  });

  it('失败后 60 秒内不重复请求；gapMs:0 强制重试', async () => {
    let n = 0;
    _setLicenseConfigHttpForTests(async () => {
      n += 1;
      return null;
    });
    await refreshLicenseApiConfig({ now: 10_000 });
    const first = n;
    expect(first).toBeGreaterThan(0);
    const skipped = await refreshLicenseApiConfig({ now: 20_000 });
    expect(skipped.ok).toBe(false);
    expect(n).toBe(first);
    await refreshLicenseApiConfig({ now: 20_000, gapMs: 0 });
    expect(n).toBeGreaterThan(first);
  });

  it('换过地址后也能切回默认地址', async () => {
    setLicenseApiBase('https://old.example/lic');
    _setLicenseConfigHttpForTests(async () => '{"apiBase":"https://baizai.xyz/lic"}');
    const res = await refreshLicenseApiConfig({ now: 1000 });
    expect(res).toEqual({ ok: true, apiBase: 'https://baizai.xyz/lic' });
    expect(currentLicenseApiBase()).toBe('https://baizai.xyz/lic');
  });
});