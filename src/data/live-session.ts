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
 *  - 不足 30 秒不记（与 ActivityTracker 的 MIN_SESSION_MS 同一把尺子）；
 *  - 同一 start 已经有会话时取大的、只补差额（跨设备重复恢复不会双计）。
 *
 * 纯函数，不碰 store / DOM；落盘由调用方决定。
 * ============================================================ */
import type { LiveReading, ReaderBook, ReadingSession } from './schema';

/** 与 ActivityTracker.MIN_SESSION_MS 一致：短于这个时长的会话不记 */
export const MIN_LIVE_SECONDS = 30;

const clamp01 = (x: number): number => Math.min(1, Math.max(0, x));

/**
 * 草稿 → 正式会话。`end` 用最后一次活动时间，不用当前时间——
 * 用户离开后隔天再打开，不能把整夜算成阅读。
 */
export function liveToSession(live: LiveReading): ReadingSession | null {
  if (!live || !Number.isFinite(live.start) || live.start <= 0) return null;
  const seconds = Math.round(Number(live.seconds) || 0);
  if (seconds <= 0) return null;
  const lastActive = Number(live.lastActive);
  const end = Math.max(live.start, Number.isFinite(lastActive) ? lastActive : live.start);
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
 * 把一本书的残留草稿收尾。
 *
 * 返回「数据变了没有」——清掉草稿也算变，调用方据此决定要不要落盘。
 * 正常关书时草稿已经在 settle() 里清掉，所以这里通常什么都不做。
 */
export function recoverLive(book: ReaderBook, now = Date.now()): boolean {
  const reading = book?.reading;
  if (!reading || !reading.live) return false;
  const live = reading.live;
  const session = liveToSession(live);

  if (session && session.durationSeconds >= MIN_LIVE_SECONDS) {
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
      if (typeof session.percent === 'number') existing.percent = session.percent;
    } else {
      list.push(session);
      reading.stats.totalReadTime = (reading.stats.totalReadTime || 0) + session.durationSeconds;
      reading.stats.lastReadTime = Math.max(reading.stats.lastReadTime || 0, session.end);
      if (now > (book.updatedAt || 0)) book.updatedAt = now;
    }
  }

  /* 草稿一律清掉：留着它下次启动还会再收一遍 */
  delete reading.live;
  return true;
}

/** 多本一起收（启动时跑一次），返回补回了几段会话 */
export function recoverLiveSessions(data: { books?: ReaderBook[] }, now = Date.now()): number {
  let recovered = 0;
  for (const book of data?.books || []) {
    const live = book?.reading?.live;
    if (!live) continue;
    const seconds = Math.round(Number(live.seconds) || 0);
    if (recoverLive(book, now) && seconds >= MIN_LIVE_SECONDS) recovered += 1;
  }
  return recovered;
}
