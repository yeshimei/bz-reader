/* ============================================================
 * bz-reader · 六插件共用公告已读记录（data/announcement-seen.ts）
 *
 * 同一个库内六个插件共用一份已读：<vault.configDir>/bz-announcement-seen.json，
 * 结构 { "ids": ["…"] }，最多 50 条，超出丢最前面的（先进先出）。
 * 读写统一走 vault.adapter；读失败 / 文件不存在 / JSON 坏 / ids 不是数组 → 当空。
 * 写共享文件失败不拦弹窗（本插件自己的 announcementSeenId 兜底照旧写）。
 * ============================================================ */

export const ANNOUNCE_SEEN_FILE = 'bz-announcement-seen.json';
export const ANNOUNCE_SEEN_MAX = 50;

/** 最小 adapter 面：与 Obsidian vault.adapter 对齐，测试可注入内存假实现 */
export interface AnnounceSeenAdapter {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
}

/** 已读记录文件在库内的相对路径（不自己拼绝对路径） */
export function announceSeenPath(configDir: string): string {
  const base = String(configDir || '').replace(/^\/+|\/+$/g, '');
  return base ? `${base}/${ANNOUNCE_SEEN_FILE}` : ANNOUNCE_SEEN_FILE;
}

/** 读已读 id 列表；任何异常都当空数组 */
export async function readAnnouncementSeen(adapter: AnnounceSeenAdapter, path: string): Promise<string[]> {
  let raw: string;
  try {
    if (!(await adapter.exists(path))) return [];
    raw = await adapter.read(path);
  } catch {
    return [];
  }
  try {
    const doc = JSON.parse(raw) as { ids?: unknown } | null;
    if (doc && Array.isArray(doc.ids)) {
      return doc.ids.filter((x): x is string => typeof x === 'string');
    }
  } catch {
    /* 坏 JSON → 空 */
  }
  return [];
}

/**
 * 记一条已读：去重后追加，裁剪到 50 条（FIFO）。
 * 可传入已读到的列表，避免重复读盘；写失败被吞掉，不影响弹窗。
 */
export async function rememberAnnouncementSeen(
  adapter: AnnounceSeenAdapter,
  path: string,
  id: string,
  existing?: string[],
): Promise<void> {
  const idClean = String(id || '');
  if (!idClean) return;
  const prev = existing ?? (await readAnnouncementSeen(adapter, path));
  let ids = prev.filter((x) => x !== idClean);
  ids.push(idClean);
  if (ids.length > ANNOUNCE_SEEN_MAX) ids = ids.slice(ids.length - ANNOUNCE_SEEN_MAX);
  try {
    await adapter.write(path, JSON.stringify({ ids }));
  } catch {
    /* 写失败不拦弹窗：兜底记录由本插件自己的 announcementSeenId 负责 */
  }
}
