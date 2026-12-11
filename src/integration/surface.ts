/* ============================================================
 * bz-reader · BSP v1 状态卡（src/integration/surface.ts）
 *
 * 读书的时候，岛应该知道：哪本书、第几章、读了多久、今天够不够。
 * 这个模块只做「推送」：把 ReaderView 给的一份快照收口成一张卡，
 * 发到 bz home 的 window['bz-home:surface']。动作从岛上回来时，
 * 再落回当前阅读视图的 surfaceAct()。
 *
 * 协议是冻结的：这里用的字段与 docs/bsp-v1.md 完全一致；
 * bz home 不在（没装 / 没开）时整段安静退出，绝不影响阅读。
 * ============================================================ */

import type { App } from 'obsidian';
import { onLocaleChange, t } from '../i18n';
import { VIEW_TYPE_READER } from '../view/reader-view';
import type { ReaderStore } from '../data/store';
import type { IslandPrefs } from '../data/settings';

const HOST_KEY = 'bz-home:surface';
const HOST_EVENT = 'bz-surface:host';
const PROVIDER_EVENT = 'bz-surface:provider';
const REVOKED_EVENT = 'bz-surface:revoked';
const PROVIDER_ID = 'bz-reader';
const PUSH_GAP_MS = 2_000;
const HEARTBEAT_MS = 20_000;

type CardStatus = 'live' | 'due' | 'done' | 'ambient';
type SettingsValue = boolean | string;

/**
 * 上岛设置：宿主只负责渲染，schema 与文案都归 reader。
 * 这里只声明**真的会生效**的项，关掉后卡上确实少东西。
 *
 * 每次握手现取文案（不是模块加载时冻结）：宿主按 reader 当前界面语言
 * 渲染这份 schema，切了语言重新握手就能跟着变。
 */
function islandSettings(): unknown {
  return {
    groups: [
      {
        id: 'moments',
        label: t('island.group.moments'),
        items: [
          { id: 'open', kind: 'switch', label: t('island.item.open.label'), sub: t('island.item.open.sub'), default: true },
          { id: 'resume', kind: 'switch', label: t('island.item.resume.label'), sub: t('island.item.resume.sub'), default: true },
        ],
      },
      {
        id: 'content',
        label: t('island.group.content'),
        items: [
          { id: 'title', kind: 'switch', label: t('island.item.title.label'), sub: t('island.item.title.sub'), default: true },
          { id: 'chapter', kind: 'switch', label: t('island.item.chapter.label'), sub: t('island.item.chapter.sub'), default: true },
          { id: 'progress', kind: 'switch', label: t('island.item.progress.label'), sub: t('island.item.progress.sub'), default: true },
          { id: 'today', kind: 'switch', label: t('island.item.today.label'), sub: t('island.item.today.sub'), default: true },
          { id: 'stats', kind: 'switch', label: t('island.item.stats.label'), sub: t('island.item.stats.sub'), default: false },
        ],
      },
      {
        id: 'actions',
        label: t('island.group.actions'),
        items: [
          { id: 'pause', kind: 'switch', label: t('island.item.pause.label'), sub: t('island.item.pause.sub'), default: true },
          { id: 'bookmark', kind: 'switch', label: t('island.item.bookmark.label'), sub: t('island.item.bookmark.sub'), default: true },
          { id: 'focus', kind: 'switch', label: t('island.item.focus.label'), sub: t('island.item.focus.sub'), default: false },
        ],
      },
      {
        id: 'looks',
        label: t('island.group.looks'),
        items: [
          { id: 'privacy', kind: 'switch', label: t('island.item.privacy.label'), sub: t('island.item.privacy.sub'), default: true },
        ],
      },
    ],
  };
}

/** BSP 的值 key（`group.item`）→ reader 自己的字段 */
const ISLAND_ITEM_FIELD: Record<string, keyof IslandPrefs> = {
  'moments.open': 'open',
  'moments.resume': 'resume',
  'content.title': 'title',
  'content.chapter': 'chapterName',
  'content.progress': 'progress',
  'content.today': 'today',
  'content.stats': 'stats',
  'actions.pause': 'pause',
  'actions.bookmark': 'bookmark',
  'actions.focus': 'focus',
  'looks.privacy': 'privacy',
};

/** 宿主回调设置时的入口；写盘与重发卡由插件负责 */
export interface IslandPrefsBridge {
  read: () => IslandPrefs;
  write: (patch: Partial<IslandPrefs>) => void;
}

interface Action {
  id: string;
  label: string;
  icon?: string;
  style?: 'primary' | 'plain' | 'danger';
}

type Block =
  | { type: 'title'; text: string; sub?: string }
  | { type: 'progress'; value: number; label?: string }
  | { type: 'timer'; mode: 'up' | 'down'; since?: number; seconds?: number; running?: boolean; label?: string }
  | { type: 'rows'; items: Array<{ k: string; v: string; mono?: boolean; meta?: string }> }
  | { type: 'badge'; text: string; tone?: 'ok' | 'warn' | 'info' }
  | { type: 'text'; text: string; dim?: boolean };

interface Card {
  key: string;
  status: CardStatus;
  importance?: number;
  since: number;
  ttl?: number;
  sticky?: boolean;
  accent?: string;
  privacy?: boolean;
  layout?: 'reader' | 'focus' | 'metric' | 'brief' | 'list' | 'form';
  surfaces?: string[];
  blocks: Block[];
  actions?: Action[];
}

interface HostApi {
  v: number;
  hello(provider: {
    id: string; name: string; version: string; homepage?: string;
    scopes: string[]; icon?: string; accent?: string;
    sub?: string;
    settings?: unknown;
    settingsValues?: Record<string, SettingsValue>;
  }, handlers?: {
    act?: (action: string, payload?: unknown) => { ok: boolean; message?: string } | Promise<{ ok: boolean; message?: string }>;
    config?: (key: string, value: SettingsValue) => { ok: boolean; message?: string } | Promise<{ ok: boolean; message?: string }>;
  }): { ok: boolean; caps?: unknown; message?: string };
  post(message: unknown): void;
  leave(providerId: string, reason?: string): void;
}

export interface ReaderSurfaceState {
  bookId: string;
  title: string;
  author: string;
  chapterTitle: string;
  percent: number;
  /** 本次会话已读秒数 */
  seconds: number;
  /** 本次会话起点（毫秒戳）；岛自己每秒走，不用心跳 */
  startedAt: number;
  running: boolean;
  speaking: boolean;
  todayMinutes: number;
  goalMinutes: number;
  streak: number;
}

interface StoredState extends ReaderSurfaceState {
  updatedAt: number;
}

/** 阅读视图上岛的最小接口：client 不 import 整个 ReaderView，避免循环依赖 */
interface SurfaceView {
  surfaceAct?: (action: string) => boolean;
  surfaceState?: () => ReaderSurfaceState | null;
}

export class ReaderSurface {
  private app: App;
  private store: ReaderStore;
  private version: string;
  private prefs: IslandPrefsBridge;
  private host: HostApi | null = null;
  private states = new Map<string, StoredState>();
  private seq = 0;
  private timer = 0;
  private lastPushAt = 0;
  private lastCardKey = '';
  private lastRunKey = '';
  private ambientPosted = false;
  private lastHadState = false;
  private listening = false;
  private helloedHost: HostApi | null = null;
  private disposed = false;
  private boundHost: ((e: Event) => void) | null = null;
  private boundProvider: ((e: Event) => void) | null = null;
  private boundRevoked: ((e: Event) => void) | null = null;
  /** 用户撤销授权：停心跳，等宿主重新广播 provider 再恢复 */
  private revoked = false;
  /** 语言变化订阅：切语言要把 schema 文案重新声明一遍 */
  private offLocale: (() => void) | null = null;

  constructor(app: App, store: ReaderStore, version: string, prefs: IslandPrefsBridge) {
    this.app = app;
    this.store = store;
    this.version = version;
    this.prefs = prefs;
  }

  start(): void {
    this.connect();
    /* 界面语言变了：schema 文案要按新语言重新声明，卡上的文案也跟着重发 */
    this.offLocale = onLocaleChange(() => this.refreshSchema());
    /* 心跳只续租：卡里的计时器是 since + host 自己走，20 秒一次足够 */
    this.startHeartbeat();
    /* 开 Obsidian 就先把「继续读」挂上去：岛不用等用户开书才有内容 */
    window.setTimeout(() => this.flush(true), 1200);
  }

  /** 让宿主按当前语言重收一份 schema；没连上就等下次握手 */
  private refreshSchema(): void {
    if (this.disposed || !this.host) return;
    this.helloedHost = null;
    this.hello();
  }

  private startHeartbeat(): void {
    if (this.timer || this.disposed) return;
    this.timer = window.setInterval(() => this.flush(true), HEARTBEAT_MS);
  }

  stop(): void {
    this.disposed = true;
    this.offLocale?.();
    this.offLocale = null;
    if (this.timer) window.clearInterval(this.timer);
    this.timer = 0;
    if (this.listening && this.boundHost) {
      document.removeEventListener(HOST_EVENT, this.boundHost);
    }
    if (this.boundProvider) document.removeEventListener(PROVIDER_EVENT, this.boundProvider);
    if (this.boundRevoked) document.removeEventListener(REVOKED_EVENT, this.boundRevoked);
    this.listening = false;
    try {
      this.host?.leave(PROVIDER_ID, 'reader unloaded');
    } catch {
      /* 宿主已经走了 */
    }
    this.host = null;
  }

  /* ---------------- 连接 ---------------- */

  private connect(): void {
    const host = (window as unknown as Record<string, unknown>)[HOST_KEY] as HostApi | undefined;
    if (host && host.v === 1) {
      this.host = host;
      this.hello();
    }
    /* 即使当前有宿主也要订阅：bz home 重载后全局对象会换人，旧引用不能一直用 */
    if (this.listening) return;
    this.listening = true;
    this.boundHost = (e: Event): void => {
      const detail = (e as CustomEvent).detail as HostApi | undefined;
      if (!detail || detail.v !== 1) return;
      if (detail === this.host) return;
      this.host = detail;
      this.hello();
    };
    document.addEventListener(HOST_EVENT, this.boundHost);

    /* 重新授权：宿主会再广播一次 provider 信息，收到就把心跳和推送恢复 */
    this.boundProvider = (e: Event): void => {
      const detail = (e as CustomEvent).detail as { id?: string } | undefined;
      if (!detail || detail.id !== PROVIDER_ID || !this.revoked) return;
      this.revoked = false;
      this.startHeartbeat();
      this.flush(true, true);
    };
    document.addEventListener(PROVIDER_EVENT, this.boundProvider);

    /* 撤销授权：停心跳，别再空推被丢（协议 v1 的单向通知） */
    this.boundRevoked = (e: Event): void => {
      const detail = (e as CustomEvent).detail as { id?: string } | undefined;
      if (!detail || detail.id !== PROVIDER_ID) return;
      this.revoked = true;
      if (this.timer) window.clearInterval(this.timer);
      this.timer = 0;
      this.ambientPosted = false;
      this.lastHadState = false;
    };
    document.addEventListener(REVOKED_EVENT, this.boundRevoked);
  }

  private hello(): void {
    const host = this.host;
    if (!host) return;
    if (this.helloedHost === host) {
      /* 同一任宿主重复广播：不重发 hello，避免 registry 重建 handler 时卡闪 */
      this.flush(true);
      return;
    }
    try {
      const reply = host.hello({
        id: PROVIDER_ID,
        name: 'bz Reader',
        version: this.version,
        homepage: 'https://github.com/yeshimei',
        scopes: ['read'],
        icon: 'book-open',
        accent: '#C9A46B',
        sub: t('island.hello.sub'),
        settings: islandSettings(),
        settingsValues: this.valuesOf(),
      }, {
        act: (action) => this.act(action),
        config: (key, value) => this.applyConfig(key, value),
      });
      if (reply.ok) this.helloedHost = host;
      if (reply.ok) this.flush(true);
    } catch {
      this.host = null;
    }
  }

  /** 把 schema 的 key 映射成当前值；宿主据此回显复选框 */
  private valuesOf(): Record<string, SettingsValue> {
    const prefs = this.prefs.read();
    const out: Record<string, SettingsValue> = {};
    for (const [key, field] of Object.entries(ISLAND_ITEM_FIELD)) {
      out[key] = prefs[field];
    }
    return out;
  }

  /**
   * 宿主把用户在设置页改的值交回来：落盘 + 立即重发卡。
   * 失败时返回 ok:false，宿主会回滚界面并在脚注里显示这句话。
   */
  private applyConfig(key: string, value: SettingsValue): { ok: boolean; message?: string } {
    const field = ISLAND_ITEM_FIELD[key];
    if (!field) return { ok: false, message: t('island.err.unknown') };
    if (typeof value !== 'boolean') return { ok: false, message: t('island.err.switch') };
    this.prefs.write({ [field]: value });
    this.pushSettings();
    this.flush(true, true);
    return { ok: true };
  }

  /** 设置变更后回推一次值，宿主的复选框和真实状态保持一致 */
  private pushSettings(): void {
    if (!this.host) return;
    this.seq += 1;
    try {
      this.host.post({
        v: 1,
        kind: 'event',
        id: `${PROVIDER_ID}-settings-${this.seq}`,
        from: PROVIDER_ID,
        name: 'settings',
        data: { values: this.valuesOf() },
      });
    } catch {
      this.host = null;
    }
  }

  /* ---------------- 推送 ---------------- */

  /** 阅读视图每次状态变化调这里；同一个 bookId 覆盖旧快照 */
  publish(state: ReaderSurfaceState | null): void {
    if (this.disposed) return;
    if (!state) return;
    const runKey = `${state.bookId}:${state.running ? 1 : 0}:${state.speaking ? 1 : 0}`;
    const force = runKey !== this.lastRunKey;
    this.lastRunKey = runKey;
    this.states.set(state.bookId, { ...state, updatedAt: Date.now() });
    this.flush(false, force);
  }

  /** 关书：把这个 bookId 的卡撤掉；其它还开着的书继续 */
  clear(bookId: string): void {
    if (!bookId) return;
    this.states.delete(bookId);
    /* 还有别的书开着：整家清掉再由 flush 重发当前那本，避免关掉的书留卡 */
    if (this.states.size > 0) {
      try {
        this.host?.leave(PROVIDER_ID, 'book closed');
      } catch {
        this.host = null;
      }
    }
    this.flush(false, true);
  }

  private flush(heartbeat: boolean, force = false): void {
    if (this.disposed || this.revoked) return;
    if (!this.host) {
      this.connect();
      if (!this.host) return;
    }
    const now = Date.now();
    if (!heartbeat && !force && now - this.lastPushAt < PUSH_GAP_MS) return;
    const prefs = this.prefs.read();
    const picked = this.pickState();
    /* 「打开一本书时」关掉 → 阅读卡不上岛；「继续上次阅读」关掉 → 也不挂环境卡 */
    const state = picked && prefs.open ? picked : null;
    const ambient = !state && prefs.resume ? this.ambientCard(now) : null;
    /* 关掉最后一本书：先把活卡撤干净，再挂「继续读」，不然两张会同时留在岛上 */
    if (!state && this.lastHadState) {
      this.lastHadState = false;
      try {
        this.host.leave(PROVIDER_ID, 'reading closed');
      } catch {
        this.host = null;
        return;
      }
    }
    if (state) this.lastHadState = true;
    /* 开书后先把上一轮的「继续《…》」撤掉，别让同一本占两张卡 */
    if (state && this.ambientPosted) {
      this.ambientPosted = false;
      try {
        this.host.leave(PROVIDER_ID, 'reading started');
      } catch {
        this.host = null;
        return;
      }
    }
    const card = state ? this.cardFor(state, now) : ambient;
    if (!card) {
      /* 没有可展示的卡：让 host 把自家旧卡全撤掉，别留一张过期的书卡 */
      try {
        this.host.leave(PROVIDER_ID, 'nothing to show');
      } catch {
        this.host = null;
      }
      this.lastCardKey = '';
      this.ambientPosted = false;
      return;
    }
    if (!state) this.ambientPosted = true;
    this.lastPushAt = now;
    this.lastCardKey = card.key;
    this.seq += 1;
    try {
      this.host.post({
        v: 1,
        kind: 'card',
        id: `${PROVIDER_ID}-${this.seq}`,
        from: PROVIDER_ID,
        seq: this.seq,
        card,
      });
    } catch {
      this.host = null;
    }
  }

  private pickState(): StoredState | null {
    let latest: StoredState | null = null;
    for (const state of this.states.values()) {
      if (!latest || state.updatedAt > latest.updatedAt) latest = state;
    }
    return latest;
  }

  /* ---------------- 卡片 ---------------- */

  private cardFor(state: StoredState, now: number): Card {
    const prefs = this.prefs.read();
    const pct = Math.max(0, Math.min(1, state.percent || 0));
    const chapter = state.chapterTitle.trim();
    const percent = Math.round(pct * 100);
    const blocks: Block[] = [];
    if (prefs.title) {
      const status = state.running ? t('island.card.reading') : t('island.card.paused');
      const today = t('island.card.todayLine', { min: state.todayMinutes, goal: state.goalMinutes });
      blocks.push({
        type: 'title',
        text: state.title || t('common.untitled'),
        sub: prefs.today ? `${status} · ${today}` : status,
      });
    }
    if (prefs.progress) {
      blocks.push({ type: 'progress', value: pct, label: prefs.chapterName ? t('island.card.progress') : undefined });
    }
    blocks.push({
      type: 'timer',
      mode: 'up',
      since: state.running ? state.startedAt : undefined,
      seconds: state.seconds,
      running: state.running,
      label: state.speaking ? t('island.card.listening') : state.running ? t('island.card.session') : t('island.card.read'),
    });
    const rows: Array<{ k: string; v: string; meta?: string }> = [];
    if (prefs.today) {
      rows.push({
        k: t('island.card.today'),
        v: t('island.card.minutes', { min: state.todayMinutes, goal: state.goalMinutes }),
        meta: t('island.card.todayMeta'),
      });
    }
    if (prefs.stats) {
      rows.push({ k: t('island.card.streak'), v: t('island.card.days', { n: state.streak }), meta: t('island.card.weekMeta') });
    }
    if (prefs.chapterName) {
      rows.push({ k: t('island.card.chapter'), v: chapter || t('island.card.noChapter'), meta: `${percent}%` });
    }
    if (rows.length) blocks.push({ type: 'rows', items: rows });
    if (state.speaking) blocks.push({ type: 'badge', text: t('island.card.speaking'), tone: 'info' });

    const actions: Action[] = [];
    if (prefs.pause && state.running) {
      actions.push({ id: 'pause', label: t('island.action.pause'), icon: 'pause', style: 'primary' });
    }
    /* 「继续读」是暂停后的主动作，不算可关的动作项 */
    if (!state.running) {
      actions.push({ id: 'resume', label: t('island.action.resume'), icon: 'play', style: 'primary' });
    }
    if (prefs.bookmark) actions.push({ id: 'bookmark', label: t('island.action.bookmark'), icon: 'bookmark' });
    if (prefs.focus) actions.push({ id: 'focus', label: t('island.action.focus'), icon: 'maximize' });

    return {
      key: `reading:${state.bookId}`,
      status: 'live',
      importance: state.running ? 940 : 880,
      since: state.running && state.startedAt ? state.startedAt : now,
      /* 0 = 不按 ttl 过期：活卡靠 20 秒心跳续租，关书时由 clear() 撤销 */
      ttl: 0,
      accent: '#C9A46B',
      privacy: prefs.privacy,
      layout: 'reader',
      surfaces: ['island'],
      blocks,
      actions,
    };
  }

  /** 没开书：把最近一本挂成 ambient，岛收起时有一行「继续《…》」 */
  private ambientCard(now: number): Card | null {
    const prefs = this.prefs.read();
    if (!prefs.resume) return null;
    const data = this.store.get() as {
      books?: Array<{
        id: string;
        meta?: { title?: string; author?: string };
        reading?: {
          position?: { percent?: number; chapterTitle?: string };
          stats?: { lastReadTime?: number };
        };
      }>;
    };
    const books = Array.isArray(data.books) ? data.books : [];
    let best: (typeof books)[number] | null = null;
    let bestAt = 0;
    for (const book of books) {
      const reading = book.reading;
      const pct = Number(reading?.position?.percent) || 0;
      const at = Number(reading?.stats?.lastReadTime) || 0;
      if (pct <= 0 || pct >= 1 || !at) continue;
      if (at > bestAt) {
        bestAt = at;
        best = book;
      }
    }
    if (!best || !bestAt) return null;
    const pct = Math.max(0, Math.min(1, Number(best.reading?.position?.percent) || 0));
    const chapter = String(best.reading?.position?.chapterTitle || '').trim();
    const blocks: Block[] = [];
    if (prefs.title) {
      blocks.push({
        type: 'title',
        text: t('island.ambient.continue', { title: best.meta?.title || t('island.ambient.prevBook') }),
        sub: prefs.chapterName && chapter ? chapter : t('island.ambient.sub'),
      });
    }
    if (prefs.progress) {
      blocks.push({ type: 'progress', value: pct, label: t('island.card.progress') });
      blocks.push({ type: 'text', text: t('island.ambient.lastAt', { pct: Math.round(pct * 100) }), dim: true });
    }
    return {
      key: 'continue',
      status: 'ambient',
      importance: 430,
      since: bestAt,
      ttl: 0,
      accent: '#C9A46B',
      privacy: prefs.privacy,
      layout: 'brief',
      surfaces: ['island'],
      blocks,
      actions: [{ id: 'continue', label: t('island.action.resume'), icon: 'play', style: 'primary' }],
    };
  }

  /* ---------------- 动作 ---------------- */

  private act(action: string): { ok: boolean; message?: string } {
    if (action === 'continue' || action === 'open') {
      const ok = this.runCommand('bz-reader:continue');
      return ok ? { ok: true } : { ok: false, message: t('island.err.noContinue') };
    }
    const view = this.activeView();
    if (!view?.surfaceAct) return { ok: false, message: t('island.err.noBook') };
    const ok = view.surfaceAct(action);
    /* 动作可能改了 running / speaking；从视图再取一次快照，避免 2 秒节流把
       「暂停」后的「继续读」吞掉（2026-12-11 真机复现）。 */
    if (ok && view.surfaceState) {
      const state = view.surfaceState();
      if (state) this.publish(state);
    }
    return ok ? { ok: true } : { ok: false, message: t('island.err.failed') };
  }

  private activeView(): SurfaceView | null {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_READER);
    if (!leaves.length) return null;
    const active = this.app.workspace.activeLeaf;
    const preferred = active && leaves.includes(active) ? active : leaves[0];
    const view = preferred.view as SurfaceView;
    if (view?.surfaceAct) return view;
    for (const leaf of leaves) {
      const v = leaf.view as unknown as SurfaceView;
      if (v?.surfaceAct) return v;
    }
    return null;
  }

  private runCommand(id: string): boolean {
    try {
      const commands = (this.app as unknown as {
        commands?: { executeCommandById?: (id: string) => unknown };
      }).commands;
      return commands?.executeCommandById?.(id) !== false;
    } catch {
      return false;
    }
  }

  /** 给设置页 / 调试用：现在有没有连上 bz home */
  isConnected(): boolean {
    return !!this.host;
  }
}
