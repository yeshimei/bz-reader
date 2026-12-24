/* ============================================================
 * bz-reader · 在线授权接口（data/license-api.ts）
 *
 * 默认地址：https://baizai.xyz/lic（已备案的 baizai.xyz 同一张 HTTPS
 * 证书；nginx 把 /lic/v1/ 前缀反代到授权服务的 /v1/*）。
 * 实际地址每次请求时从 data/license-config 取——那边支持在线更换
 * （docs/license.json），没配置 / 拉不到时就是上面这个默认值。
 *
 * 边界：
 *   · 本地签名仍由 data/license 判定；这里只把「谁在什么设备上激活/启动」
 *     记到服务端，并把服务端策略与公告带回来。
 *   · 网络失败返回 offline / timeout，不抛异常；是否阻断由 plugin.ts 决定。
 *     服务端 5xx / 坏响应返回 server_error，其它非 2xx 返回 http_<状态码>。
 *   · 只传 installId / vaultId / 平台 / 版本 / 语言 / 时区，不传库名、路径、
 *     笔记内容。vaultLabel 是可选的库显示名，已写进 PRIVACY.md。
 * ============================================================ */

import { Platform, apiVersion, requestUrl } from 'obsidian';
import { currentLicenseApiBase } from './license-config';

export interface LicenseApiMeta {
  installId: string;
  /** 随机库标识，不是库名/路径；用于按笔记库定向公告 */
  vaultId?: string;
  /** 可选库显示名；只用于管理台辨认，不参与授权判定 */
  vaultLabel?: string;
  platform: string;
  os: string;
  pluginVersion: string;
  obsidianVersion: string;
  locale: string;
  tz: string;
}

export interface LicensePolicy {
  version: number;
  requireOnlineActivation: boolean;
  offlineGraceDays: number;
  defaultMaxActivations: number;
  enforceRevocation: boolean;
  announcementsEnabled: boolean;
  backfillEnabled: boolean;
  checkIntervalHours: number;
  minPluginVersion: string;
}

export interface LicenseNotice {
  id: string;
  severity: 'info' | 'warning' | 'error';
  title: string;
  body: string;
  actionLabel: string;
  actionUrl: string;
  dismissible: boolean;
  once: boolean;
  priority: number;
}

export interface LicenseApiResult {
  ok: boolean;
  /** 服务端错误码；网络失败时是本地归纳的 offline / timeout */
  error?: string;
  /** active / revoked / expired / unknown / device_limit */
  status?: string;
  /** 这枚码在服务端有没有记录 */
  known?: boolean;
  /** 这台设备在服务端有没有有效激活记录 */
  activated?: boolean;
  /** 当前授权码已激活的设备数 */
  used?: number;
  /** 允许的设备数 */
  maxAct?: number;
  /** 服务端记录的授权码号（BZR2 payload 里的 id） */
  codeId?: string;
  /** 服务端认为这枚码已被停用 */
  revoked?: boolean;
  plan?: string;
  exp?: number;
  legacy?: boolean;
  legacyOver?: boolean;
  policy?: LicensePolicy;
  notices?: LicenseNotice[];
  /** 403 revoked 时返回的单条公告 */
  notice?: LicenseNotice;
  serverTime?: string;
}

function platformName(): string {
  return Platform.isMobile ? 'mobile' : 'desktop';
}

function osName(): string {
  if (Platform.isMacOS) return 'macos';
  if (Platform.isWin) return 'windows';
  if (Platform.isLinux) return 'linux';
  if (Platform.isIosApp) return 'ios';
  if (Platform.isAndroidApp) return 'android';
  return 'unknown';
}

/** 组装请求里的环境信息。pluginVersion 由调用方传 manifest.version。 */
export function licenseApiMeta(
  installId: string,
  pluginVersion: string,
  vaultId = '',
  vaultLabel = '',
): LicenseApiMeta {
  let locale = '';
  let tz = '';
  try {
    locale = navigator.language || '';
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch {
    /* 某些旧 WebView 没有 Intl；留空即可 */
  }
  return {
    installId,
    vaultId: String(vaultId || '').slice(0, 120),
    vaultLabel: String(vaultLabel || '').slice(0, 80),
    platform: platformName(),
    os: osName(),
    pluginVersion: String(pluginVersion || ''),
    obsidianVersion: String(apiVersion || ''),
    locale,
    tz,
  };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        window.clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

function text(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return '';
}

function asPolicy(raw: unknown): LicensePolicy | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const p = raw as Record<string, unknown>;
  return {
    version: Number(p.version) || 1,
    requireOnlineActivation: p.requireOnlineActivation !== false,
    offlineGraceDays: Number(p.offlineGraceDays) || 0,
    defaultMaxActivations: Number(p.defaultMaxActivations) || 999,
    enforceRevocation: p.enforceRevocation !== false,
    announcementsEnabled: p.announcementsEnabled !== false,
    backfillEnabled: p.backfillEnabled !== false,
    checkIntervalHours: Number(p.checkIntervalHours) || 6,
    minPluginVersion: text(p.minPluginVersion),
  };
}

function asNotice(raw: unknown): LicenseNotice | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const n = raw as Record<string, unknown>;
  const severity = n.severity === 'error' ? 'error' : n.severity === 'warning' ? 'warning' : 'info';
  const id = text(n.id).trim();
  const title = text(n.title).trim();
  const body = text(n.body).trim();
  if (!id || (!title && !body)) return undefined;
  return {
    id: id.slice(0, 100),
    severity,
    title: title.slice(0, 120),
    body: body.slice(0, 4000),
    actionLabel: text(n.actionLabel).slice(0, 60),
    actionUrl: text(n.actionUrl).slice(0, 500),
    dismissible: n.dismissible !== false,
    once: n.once !== false,
    priority: Number(n.priority) || 0,
  };
}

function asNotices(raw: unknown): LicenseNotice[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(asNotice).filter((n): n is LicenseNotice => !!n);
}

async function post(path: string, body: unknown): Promise<LicenseApiResult> {
  try {
    const res = await withTimeout(
      requestUrl({
        url: `${currentLicenseApiBase()}${path}`,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        throw: false,
      }),
      8000,
    );
    const raw: unknown = res.json;
    const data: Record<string, unknown> =
      raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const ok2xx = res.status >= 200 && res.status < 300;
    let error = text(data.error).trim();
    if (!error && !ok2xx) error = res.status >= 500 ? 'server_error' : `http_${res.status}`;
    if (!error && (data.ok === false || !raw || typeof raw !== 'object')) error = 'server_error';
    const status = text(data.status);
    const codeId = text(data.codeId);
    const plan = text(data.plan);
    const serverTime = text(data.serverTime);
    return {
      ok: ok2xx && data.ok !== false && !error,
      error: error || undefined,
      status: status || undefined,
      known: typeof data.known === 'boolean' ? data.known : undefined,
      activated: typeof data.activated === 'boolean' ? data.activated : undefined,
      used: typeof data.used === 'number' ? data.used : undefined,
      maxAct: typeof data.maxAct === 'number' ? data.maxAct : undefined,
      codeId: codeId || undefined,
      revoked: data.revoked === true ? true : undefined,
      plan: plan || undefined,
      exp: typeof data.exp === 'number' ? data.exp : undefined,
      legacy: data.legacy === true ? true : undefined,
      legacyOver: data.legacyOver === true ? true : undefined,
      policy: asPolicy(data.policy),
      notices: asNotices(data.notices),
      notice: asNotice(data.notice),
      serverTime: serverTime || undefined,
    };
  } catch (e) {
    const msg = (e as Error)?.message || 'offline';
    return { ok: false, error: msg === 'timeout' ? 'timeout' : 'offline' };
  }
}

/** 首次激活时上报；服务端按 installId 判断是不是同一台设备。 */
export function activateOnline(code: string, meta: LicenseApiMeta): Promise<LicenseApiResult> {
  return post('/v1/activate', { code, ...meta });
}

/** 存量码首次上报：服务端已知码只登记设备，不占新名额。 */
export function backfillOnline(code: string, meta: LicenseApiMeta): Promise<LicenseApiResult> {
  return post('/v1/backfill', { code, ...meta });
}

/** 已激活用户每次启动时上报一次，用于统计活跃用户与版本分布。 */
export function checkOnline(code: string, meta: LicenseApiMeta): Promise<LicenseApiResult> {
  return post('/v1/check', { code, ...meta });
}

/** 用户主动清除本机授权时调用，释放一个设备名额；失败不影响本地清除。 */
export function deactivateOnline(code: string, meta: LicenseApiMeta): Promise<LicenseApiResult> {
  return post('/v1/deactivate', { code, installId: meta.installId });
}

/** 拉一次服务端策略；管理台改值后，插件下次 check 即可生效。 */
export async function getPolicyOnline(): Promise<LicensePolicy | undefined> {
  try {
    const res = await withTimeout(
      requestUrl({ url: `${currentLicenseApiBase()}/v1/policy`, method: 'GET', throw: false }),
      8000,
    );
    const data = (res.json ?? {}) as Record<string, unknown>;
    return asPolicy(data.policy);
  } catch {
    return undefined;
  }
}

