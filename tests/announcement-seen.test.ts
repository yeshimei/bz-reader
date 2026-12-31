import { describe, expect, it } from 'vitest';
import {
  ANNOUNCE_SEEN_MAX,
  announceSeenPath,
  readAnnouncementSeen,
  rememberAnnouncementSeen,
  type AnnounceSeenAdapter,
} from '../src/data/announcement-seen';

/* ============================================================
 * 共用公告已读记录：纯逻辑 + 内存假 adapter（announcement-spec §8.3）。
 * 文件不存在 / 读失败 / JSON 坏 / ids 不是数组 → []；写失败被吞、不拦弹窗。
 * ============================================================ */

class MemAdapter implements AnnounceSeenAdapter {
  files = new Map<string, string>();
  failWrite = false;

  async exists(path: string): Promise<boolean> {
    return this.files.has(path);
  }
  async read(path: string): Promise<string> {
    const v = this.files.get(path);
    if (v === undefined) throw new Error('ENOENT');
    return v;
  }
  async write(path: string, data: string): Promise<void> {
    if (this.failWrite) throw new Error('EWRITE');
    this.files.set(path, data);
  }
}

const PATH = '.obsidian/bz-announcement-seen.json';

describe('announceSeenPath', () => {
  it('拼到 configDir 下，首尾斜杠去掉；configDir 为空时只用文件名', () => {
    expect(announceSeenPath('.obsidian')).toBe(PATH);
    expect(announceSeenPath('/.obsidian/')).toBe(PATH);
    expect(announceSeenPath('')).toBe('bz-announcement-seen.json');
  });
});

describe('readAnnouncementSeen', () => {
  it('文件不存在 → 空数组', async () => {
    const adapter = new MemAdapter();
    expect(await readAnnouncementSeen(adapter, PATH)).toEqual([]);
  });

  it('JSON 坏 → 空数组', async () => {
    const adapter = new MemAdapter();
    adapter.files.set(PATH, '{not json');
    expect(await readAnnouncementSeen(adapter, PATH)).toEqual([]);
  });

  it('ids 不是数组 → 空数组', async () => {
    const adapter = new MemAdapter();
    adapter.files.set(PATH, JSON.stringify({ ids: 'nope' }));
    expect(await readAnnouncementSeen(adapter, PATH)).toEqual([]);
  });

  it('只保留字符串 id', async () => {
    const adapter = new MemAdapter();
    adapter.files.set(PATH, JSON.stringify({ ids: ['a', 1, null, 'b'] }));
    expect(await readAnnouncementSeen(adapter, PATH)).toEqual(['a', 'b']);
  });

  it('读失败 → 空数组', async () => {
    const adapter: AnnounceSeenAdapter = {
      exists: async () => {
        throw new Error('EEXIST');
      },
      read: async () => '',
      write: async () => undefined,
    };
    expect(await readAnnouncementSeen(adapter, PATH)).toEqual([]);
  });
});

describe('rememberAnnouncementSeen', () => {
  it('去重后追加；重复记同一条不会多出一条', async () => {
    const adapter = new MemAdapter();
    await rememberAnnouncementSeen(adapter, PATH, 'a');
    await rememberAnnouncementSeen(adapter, PATH, 'b');
    await rememberAnnouncementSeen(adapter, PATH, 'a');
    expect(await readAnnouncementSeen(adapter, PATH)).toEqual(['b', 'a']);
  });

  it('超出 50 条丢最前面的（FIFO）', async () => {
    const adapter = new MemAdapter();
    for (let i = 0; i < ANNOUNCE_SEEN_MAX + 5; i += 1) {
      await rememberAnnouncementSeen(adapter, PATH, `id-${i}`);
    }
    const ids = await readAnnouncementSeen(adapter, PATH);
    expect(ids).toHaveLength(ANNOUNCE_SEEN_MAX);
    expect(ids[0]).toBe('id-5');
    expect(ids[ids.length - 1]).toBe('id-54');
  });

  it('可传入已读列表，避免重复读盘', async () => {
    const adapter = new MemAdapter();
    await rememberAnnouncementSeen(adapter, PATH, 'x', ['a', 'b']);
    expect(await readAnnouncementSeen(adapter, PATH)).toEqual(['a', 'b', 'x']);
  });

  it('写失败被吞，不抛错；旧记录保留', async () => {
    const adapter = new MemAdapter();
    adapter.files.set(PATH, JSON.stringify({ ids: ['old'] }));
    adapter.failWrite = true;
    await expect(rememberAnnouncementSeen(adapter, PATH, 'new')).resolves.toBeUndefined();
    expect(await readAnnouncementSeen(adapter, PATH)).toEqual(['old']);
  });

  it('空 id 不写', async () => {
    const adapter = new MemAdapter();
    await rememberAnnouncementSeen(adapter, PATH, '');
    expect(adapter.files.has(PATH)).toBe(false);
  });
});
