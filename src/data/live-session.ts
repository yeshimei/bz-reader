/* ============================================================
 * bz-reader · 进行中会话草稿的收尾（data/live-session.ts）
 *
 * 2026-12-08（QQ 频道 Pluto 反馈）：Obsidian 被强杀 / 安卓后台回收时，
 * 关书流程走不到，整段阅读时长（以及只存在内存里的会话）就丢了。
 * 阅读中每 60 秒往 `reading.live` 写一份快照并落盘，启动时在这里把它
 * 收成正式会话。
 *
 * 三条口径：
 *  - 只认快照里的 `seconds`，绝不按 now - start 推算（离开的时间不算阅读）；
 *  - 不足 MIN_SESSION_MS 不记（与 ActivityTracker 共用同一个常量）；
 *  - 同一 start 已经有会话时取大的、只补差额（跨设备重复恢复不会双计）。
 *
 * 纯函数，不碰 store / DOM；落盘由调用方决定。
 * ============================================================ */
import type { LiveReading, ReaderBook, ReadingSession } from './schema';
import { MIN_SESSION_MS } from './schema';

/** 从毫秒门槛派生，别在第二处再写一个 30 */
export const MIN_LIVE_SECONDS = MIN_SESSION_MS / 1000;

/** 时钟回拨的容忍度：start 比现在还晚这么多，当垃圾数据丢掉 */
const FUTURE_SLACK_MS = 5 * 60_000;

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

/**
 * 草稿 → 正式会话。`end` 用最后一次活动时间，不用当前时间——
 * 用户离开后隔天再打开，不能把整夜算成阅读；`end` 也不许超过现在。
 */
export function liveToSession(live: LiveReading, now = Date.now()): ReadingSession | null {
  if (!live || !Number.isFinite(live.start) || live.start <= 0) return null;
  const seconds = Math.floor(Number(live.seconds) || 0);
  if (seconds <= 0) return null;
  const lastActive = Number(live.lastActive);
  const end = Math.min(now, Math.max(live.start, Number.isFinite(lastActive) ? lastActive : live.start));
  const out: ReadingSession = { start: live.start, end, durationSeconds: seconds };
  if (typeof live.percent === 'number' && Number.isFinite(live.percent)) out.percent = clamp01(live.percent);
  if (typeof live.chapterIndex === 'number' && Number.isFinite(live.chapterIndex)) out.chapterIndex = live.chapterIndex;
  if (typeof live.chapterTitle === 'string' && live.chapterTitle) out.chapterTitle = live.chapterTitle;
  if (typeof live.interruptions === 'number' && live.interruptions > 0) out.interruptions = live.interruptions;
  if (typeof live.turns === 'number' && live.turns > 0) out.turns = live.turns;
  if (typeof live.ttsSeconds === 'number' && live.ttsSeconds > 0) out.ttsSeconds = live.ttsSeconds;
  if (live.mode === 'paged' || live.mode === 'scroll') out.mode = live.mode;
  if (live.device === 'desktop' || live.device === 'mobile') out.device = live.device;
  return out;
}

/**
 * 统计层用：这本书当前有一段「该算进时长」的进行中会话吗？
 *
 * 返回 null 的三种情况：没有草稿、草稿太短、同一 start 已经有正式会话
 * （挂载重试或跨设备恢复已经算过，再算一次就是双计）。
 */
export function liveSessionFor(reading: ReaderBook['reading'], now = Date.now()): ReadingSession | null {
  const live = reading?.live;
  if (!live) return null;
  if (!(live.start > 0) || live.start > now + FUTURE_SLACK_MS) return null;
  const session = liveToSession(live, now);
  if (!session || session.durationSeconds * 1000 < MIN_SESSION_MS) return null;
  if ((reading.sessions || []).some((s) => s.start === session.start)) return null;
  return session;
}

/**
 * 把一本书的残留草稿收尾。
 *
 * 返回 `restored`（补回了一段会话）/ `cleaned`（草稿太短或无效，只清掉）/
 * `none`（本来就没草稿）。调用方据此决定要不要落盘。
 */
export function recoverLive(book: ReaderBook, now = Date.now()): 'restored' | 'cleaned' | 'none' {
  const reading = book?.reading;
  if (!reading || !reading.live) return 'none';
  const live = reading.live;
  const session = liveToSession(live, now);
  const usable =
    !!session && live.start <= now + FUTURE_SLACK_MS && session.durationSeconds * 1000 >= MIN_SESSION_MS;

  if (usable) {
    if (!Array.isArray(reading.sessions)) reading.sessions = [];
    if (!reading.stats) reading.stats = { totalReadTime: 0, lastReadTime: 0 };
    const list = reading.sessions;
    const existing = list.find((s) => s.start === session.start);
    if (existing) {
      /* 跨设备重复恢复：同一段已经结算过，只补差额，不再加一条 */
      const diff = session.durationSeconds - (existing.durationSeconds || 0);
      if (diff > 0) {
        existing.durationSeconds = session.durationSeconds;
        reading.stats.totalReadTime = (reading.stats.totalReadTime || 0) + diff;
      }
      existing.end = Math.max(existing.end || 0, session.end);
      /* 进度只增不减：回翻过的书不能让恢复把进度改小 */
      if (typeof session.percent === 'number') existing.percent = Math.max(existing.percent || 0, session.percent);
    } else {
      list.push(session);
      reading.stats.totalReadTime = (reading.stats.totalReadTime || 0) + session.durationSeconds;
    }
    reading.stats.lastReadTime = Math.max(reading.stats.lastReadTime || 0, session.end);
    if (now > (book.updatedAt || 0)) book.updatedAt = now;
  }

  /* 草稿一律清掉：留着它下次启动还会再收一遍 */
  delete reading.live;
  return usable ? 'restored' : 'cleaned';
}

/** 多本一起收（启动时跑一次）：分别报补回几本、清掉几本 */
export function recoverLiveSessions(
  data: { books?: ReaderBook[] },
  now = Date.now(),
): { restored: number; cleaned: number } {
  let restored = 0;
  let cleaned = 0;
  for (const book of data?.books || []) {
    const result = recoverLive(book, now);
    if (result === 'restored') restored += 1;
    else if (result === 'cleaned') cleaned += 1;
  }
  return { restored, cleaned };
}
