/* ============================================================
 * bz-reader · 划线想法的知识库同步落盘（shell/kb-sync-io.ts）
 *
 * data/kb-sync.ts 只算「这篇笔记长什么样」；这里管五件事：
 *   1. **防抖**：划线是一次一次点的，每点一下重写整篇 + 重嵌整篇太浪费。
 *      攒 5 秒再写一次，按书分开计时（A 书的改动不该等 B 书）。
 *   2. **复查开关**：5 秒里用户完全可能把开关关掉，落笔前再问一次，
 *      不然「关了还在写」就成了用户抓得到的 bug。
 *   3. **原子写**：先写 .tmp 再改名，与导出同一套路——半截文件会被 bz 的
 *      索引当成正文切进去。
 *   4. **同名书不互相覆盖**：主路径已被另一本书占用时（frontmatter 的
 *      bookId 对不上），改用带 id 短码的备用路径。
 *   5. **清空即删**：这本书的划线想法都删光时，把镜像文件也删掉；
 *      留着会让索引里一直能搜到已经删掉的句子。
 *
 * 写失败一律静默：知识库同步是后台补强，不该因为一次 IO 失败在阅读时弹错
 * （与「失败要说人话」的取舍：这里说了一句也没人要看，下次划线 / 开书会再写）。
 * ============================================================ */
import type { App } from 'obsidian';
import { ensureDir } from '../data/export';
import { buildKbNote, KB_SYNC_DIR, kbNotePath, kbNotePathAlt } from '../data/kb-sync';
import type { ReaderBook } from '../data/schema';

/** 攒多久写一次：太短会在快速划几句时连写，太长会让人以为「没同步」 */
export const KB_SYNC_DEBOUNCE_MS = 5000;

const pending = new Map<string, ReaderBook>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

type AppLike = App | null | undefined;

/** 主路径被别的书占着就换备用路径（读不到 / 没 bookId 都当自己的） */
async function targetPathOf(app: App, book: ReaderBook): Promise<string> {
  const primary = kbNotePath(book);
  try {
    const adapter = app.vault?.adapter;
    if (!adapter || !(await adapter.exists(primary))) return primary;
    const text = String(await adapter.read(primary)).slice(0, 600);
    const match = /^bookId:\s*"([^"]*)"/m.exec(text);
    if (!match || !match[1] || match[1] === book.id) return primary;
    return kbNotePathAlt(book);
  } catch {
    return primary;
  }
}

/** 安排一次同步：同一本书的多次改动合并成一次 */
export function kbSyncSchedule(
  app: AppLike,
  book: ReaderBook | null | undefined,
  isEnabled?: () => boolean,
): void {
  if (!app || !book) return;
  pending.set(book.id, book);
  const old = timers.get(book.id);
  if (old !== undefined) clearTimeout(old);
  const timer = setTimeout(() => {
    timers.delete(book.id);
    const target = pending.get(book.id);
    pending.delete(book.id);
    /* 落笔前复查：5 秒里可能已经关掉开关 / 退出高级版 */
    if (isEnabled && !isEnabled()) return;
    if (target) void kbSyncWrite(app, target);
  }, KB_SYNC_DEBOUNCE_MS);
  timers.set(book.id, timer);
}

/** 立刻写一次（打开开关 / 划完第一句后手动补） */
export async function kbSyncWrite(app: AppLike, book: ReaderBook | null | undefined): Promise<boolean> {
  if (!app || !book) return false;
  const adapter = app?.vault?.adapter;
  if (!adapter) return false;
  try {
    const note = buildKbNote(book);
    if (!note) {
      /* 划线想法都清空了：镜像跟着走，索引里不该还留着已删的句子 */
      await kbSyncDrop(app, book);
      return false;
    }
    await ensureDir(app, KB_SYNC_DIR);
    const path = await targetPathOf(app, book);
    const tmp = `${path}.tmp`;
    try {
      await adapter.write(tmp, note.text);
      await adapter.rename(tmp, path);
    } catch {
      /* rename 不覆盖目标的平台（部分移动端）：退回就地写 */
      await adapter.write(path, note.text);
      await adapter.remove(tmp).catch(() => undefined);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 开书时补一次：镜像不存在、或内容与当前划线对不上（恢复备份、跨设备同步过）
 * 才重写。内容一样就不动——重写会让 bz 的索引白重嵌一遍。
 */
export async function kbSyncEnsure(app: AppLike, book: ReaderBook | null | undefined): Promise<boolean> {
  if (!app || !book) return false;
  const adapter = app.vault?.adapter;
  if (!adapter) return false;
  const note = buildKbNote(book);
  if (!note) return false;
  try {
    const path = await targetPathOf(app, book);
    if (await adapter.exists(path)) {
      const current = await adapter.read(path);
      if (current === note.text) return false;
    }
  } catch {
    /* 读不到就当没有，走一次写 */
  }
  return kbSyncWrite(app, book);
}

/** 删镜像（真删书时用）：主路径与备用路径都清 */
export async function kbSyncDrop(app: AppLike, book: ReaderBook | null | undefined): Promise<void> {
  if (!app || !book) return;
  const adapter = app?.vault?.adapter;
  if (!adapter) return;
  for (const path of [kbNotePath(book), kbNotePathAlt(book)]) {
    try {
      if (await adapter.exists(path)) await adapter.remove(path);
    } catch {
      /* 删不掉就留着：下次同步会再走一遍覆盖 / 删除 */
    }
  }
}
