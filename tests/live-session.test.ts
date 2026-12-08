/**
 * 进行中会话草稿（tests/live-session.test.ts）
 *
 * 2026-12-08 反馈：Obsidian 被强杀 / 安卓后台回收后，整段阅读时长丢失。
 * 现在阅读中每 60 秒把会话快照写进 `reading.live`，启动时由这里收尾成
 * 正式会话。这一组锁住四件事：
 *   · 只认已落盘的秒数（不按当前时间推算，别把离开的时间算成阅读）；
 *   · 30 秒以下不记（与 ActivityTracker 的 MIN_SESSION_MS 同口径）；
 *   · 同一 start 已经有会话时只合并、不重复记账；
 *   · `live` 必须过得了 sanitize——漏了它，读一次盘就丢。
 */
import { describe, expect, it } from 'vitest';
import type { LiveReading, ReaderBook, ReadingSession } from '../src/data/schema';
import { liveToSession, recoverLive, recoverLiveSessions } from '../src/data/live-session';
import { sanitizeDataDetailed } from '../src/data/store';

const NOW = new Date(2026, 11, 8, 15, 0).getTime();
const MIN = 60_000;

function live(over: Partial<LiveReading> = {}): LiveReading {
  return {
    start: NOW - 10 * MIN,
    lastActive: NOW - 20_000,
    seconds: 9 * MIN + 30,
    percent: 0.12,
    chapterIndex: 3,
    chapterTitle: '第三章',
    turns: 40,
    mode: 'paged',
    device: 'desktop',
    ...over,
  };
}

function makeBook(opts: { live?: LiveReading; sessions?: ReadingSession[]; total?: number } = {}): ReaderBook {
  return {
    id: 'b1',
    meta: { title: '书' },
    fileRef: { vaultPath: '书.epub', format: 'epub' },
    reading: {
      position: { percent: 0.1 },
      stats: { totalReadTime: opts.total ?? 0, lastReadTime: 0 },
      sessions: opts.sessions ?? [],
      ...(opts.live ? { live: opts.live } : {}),
    },
    notes: { highlights: [], excerpts: [], bookmarks: [] },
    addedAt: 1,
    updatedAt: 1,
  };
}

describe('liveToSession', () => {
  it('把草稿映射成正式会话：end 用最后一次活动时间，不用当前时间', () => {
    const s = liveToSession(live(), NOW);
    expect(s).not.toBeNull();
    expect(s!.start).toBe(NOW - 10 * MIN);
    expect(s!.end).toBe(NOW - 20_000);
    expect(s!.durationSeconds).toBe(9 * MIN + 30);
    expect(s!.percent).toBe(0.12);
    expect(s!.chapterIndex).toBe(3);
    expect(s!.chapterTitle).toBe('第三章');
    expect(s!.turns).toBe(40);
    expect(s!.mode).toBe('paged');
    expect(s!.device).toBe('desktop');
  });

  it('lastActive 早于 start（时钟回拨）：end 不早于 start', () => {
    const s = liveToSession(live({ start: NOW, lastActive: NOW - 5 * MIN }), NOW);
    expect(s!.end).toBe(NOW);
  });

  it('lastActive 在未来：end 夹到现在的时刻，不把未来算成阅读', () => {
    const s = liveToSession(live({ lastActive: NOW + 10 * MIN }), NOW);
    expect(s!.end).toBe(NOW);
  });

  it('start 非法或秒数为 0：不收（免得造一条 bz 会丢的垃圾会话）', () => {
    expect(liveToSession(live({ start: 0 }), NOW)).toBeNull();
    expect(liveToSession(live({ start: Number.NaN }), NOW)).toBeNull();
    expect(liveToSession(live({ seconds: 0 }), NOW)).toBeNull();
  });

  it('percent 夹在 0..1', () => {
    expect(liveToSession(live({ percent: 3 }), NOW)!.percent).toBe(1);
    expect(liveToSession(live({ percent: -1 }), NOW)!.percent).toBe(0);
  });
});

describe('recoverLive · 启动时收尾', () => {
  it('正常草稿：补一条会话、累加总时长、刷新最后阅读时间、清掉草稿', () => {
    const b = makeBook({ live: live() });
    expect(recoverLive(b, NOW)).toBe('restored');
    expect(b.reading.sessions).toHaveLength(1);
    expect(b.reading.sessions[0].durationSeconds).toBe(9 * MIN + 30);
    expect(b.reading.stats.totalReadTime).toBe(9 * MIN + 30);
    expect(b.reading.stats.lastReadTime).toBe(NOW - 20_000);
    expect(b.reading.live).toBeUndefined();
  });

  it('不足 30 秒：不记会话，但草稿要清掉（否则每次启动都白跑）', () => {
    const b = makeBook({ live: live({ seconds: 12 }) });
    expect(recoverLive(b, NOW)).toBe('cleaned');
    expect(b.reading.sessions).toHaveLength(0);
    expect(b.reading.stats.totalReadTime).toBe(0);
    expect(b.reading.live).toBeUndefined();
  });

  it('同一 start 已经有会话（跨设备重复恢复）：合并取大，不重复加总时长', () => {
    const start = NOW - 10 * MIN;
    const b = makeBook({
      total: 300,
      sessions: [{ start, end: start + 300_000, durationSeconds: 300, percent: 0.1 }],
      live: live({ start, seconds: 480 }),
    });
    recoverLive(b, NOW);
    expect(b.reading.sessions).toHaveLength(1);
    expect(b.reading.sessions[0].durationSeconds).toBe(480);
    expect(b.reading.stats.totalReadTime).toBe(480);
    /* 最后阅读时间也要跟着草稿走，否则跨设备恢复后「最后阅读」停在旧值 */
    expect(b.reading.stats.lastReadTime).toBe(NOW - 20_000);
    expect(b.reading.live).toBeUndefined();
  });

  it('进度只增不减：草稿里的 percent 比已记录的旧进度还小，不往回改', () => {
    const start = NOW - 10 * MIN;
    const b = makeBook({
      total: 300,
      sessions: [{ start, end: start + 300_000, durationSeconds: 300, percent: 0.5 }],
      live: live({ start, seconds: 480, percent: 0.2 }),
    });
    recoverLive(b, NOW);
    expect(b.reading.sessions[0].percent).toBe(0.5);
  });

  it('没有草稿：什么都不动', () => {
    const b = makeBook();
    expect(recoverLive(b, NOW)).toBe('none');
    expect(b.reading.sessions).toHaveLength(0);
  });

  it('草稿 start 非法：只清草稿，不写会话', () => {
    const b = makeBook({ live: live({ start: 0 }) });
    expect(recoverLive(b, NOW)).toBe('cleaned');
    expect(b.reading.sessions).toHaveLength(0);
    expect(b.reading.live).toBeUndefined();
  });

  it('start 在未来（时钟回拨过的垃圾数据）：丢弃，不写会污染这几天统计的会话', () => {
    const b = makeBook({ live: live({ start: NOW + 60 * MIN }) });
    expect(recoverLive(b, NOW)).toBe('cleaned');
    expect(b.reading.sessions).toHaveLength(0);
    expect(b.reading.live).toBeUndefined();
  });
});

describe('recoverLiveSessions · 多本一起收', () => {
  it('分别报补回几本、清掉几本', () => {
    const a = makeBook({ live: live() });
    const b = makeBook({ live: live({ seconds: 5 }) });
    const c = makeBook();
    expect(recoverLiveSessions({ books: [a, b, c] }, NOW)).toEqual({ restored: 1, cleaned: 1 });
  });
});

describe('sanitize 必须留住 live', () => {
  function payload(reading: unknown): unknown {
    return {
      version: 1,
      books: [
        {
          id: 'b1',
          meta: { title: '书' },
          fileRef: { vaultPath: '书.epub', format: 'epub' },
          reading: { position: { percent: 0.1 }, stats: { totalReadTime: 0, lastReadTime: 0 }, sessions: [], ...(reading as object) },
          notes: { highlights: [], excerpts: [], bookmarks: [] },
          addedAt: 1,
          updatedAt: 1,
        },
      ],
    };
  }

  it('读盘后 live 还在（漏了它，强杀恢复就永远不触发）', () => {
    const clean = sanitizeDataDetailed(payload({ live: live() }));
    expect(clean).not.toBeNull();
    const got = clean!.data.books[0].reading.live;
    expect(got?.start).toBe(NOW - 10 * MIN);
    expect(got?.seconds).toBe(9 * MIN + 30);
    expect(got?.lastActive).toBe(NOW - 20_000);
  });

  it('start 非法的 live 直接丢掉，不带进内存', () => {
    const clean = sanitizeDataDetailed(payload({ live: live({ start: 0 }) }));
    expect(clean!.data.books[0].reading.live).toBeUndefined();
  });
});
