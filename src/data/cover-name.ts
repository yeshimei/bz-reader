/* ============================================================
 * bz-reader · 封面缓存文件名（data/cover-name.ts）
 *
 * 封面缓存原来叫 `<bookId>-<size>`（没有扩展名），只有插件自己认识。
 * 但这份数据文件还要被外部（bz 书库）读，`meta.coverPath` 必须是一条
 * **能直接当 vault 图片路径用**的值：没有扩展名时，app:// 资源按扩展名
 * 推 MIME，`<img>` 拿到 octet-stream 就渲染不出来。
 *
 * 所以这里把「mime ↔ 扩展名」「索引读写」抽成纯函数：
 * cover.ts 负责 IO，本文件负责命名，两件事可以分开测。
 *
 * 索引格式向后兼容：
 *   v1  `{ "<key>": "<mime>" }`                 （旧缓存，文件无扩展名）
 *   v2  `{ "<key>": { mime, file } }`           （新缓存，src 里带扩展名）
 *
 * 2026-11-30 起还管「换数据目录后封面路径怎么重写」（纯路径推导，无 IO）。
 * ============================================================ */
import type { ReaderBook } from './schema';

export interface CoverIndexEntry {
  /** 图片 MIME（`image/jpeg` 等） */
  mime: string;
  /** 缓存目录内的文件名（相对路径） */
  file: string;
}

export type CoverIndex = Record<string, CoverIndexEntry>;

/**
 * 书 id 洗成可安全做文件名的形式。
 *
 * cover.ts 的缓存 key、`custom-<id>.<ext>` 会直接变成文件名，一个 `/` 或
 * `../` 就能把文件写到数据目录外面；store 的 sanitize 已经限过
 * `^[\w-]{1,64}$`，这里是最后一道。空 id 退回 `book`，不留空文件名。
 */
export function safeCoverId(id: string | null | undefined): string {
  return String(id ?? '').replace(/[^\w-]/g, '_').slice(0, 64) || 'book';
}

/**
 * 上传图片能**原样落盘**的扩展名；null = 浏览器可能解不了，必须先转码。
 *
 * 只放浏览器能直接显示的格式：HEIC/BMP/TIFF 这类原样存成 `.jpg` 之后，
 * `<img>` 解不出来，用户看到的是「封面已替换」+ 一片破图（R10）。
 */
export function uploadExtFor(type: string): string | null {
  return UPLOAD_MIME_EXT[String(type || '').trim().toLowerCase()] ?? null;
}

/** 浏览器没给 MIME 时按文件名后缀推断；认不出返回 null（走转码） */
export function uploadExtFromName(name: string): string | null {
  return UPLOAD_EXT[String(name || '').split('.').pop()?.toLowerCase() ?? ''] ?? null;
}

/* 一张表管「能原样存」的格式：MIME 与文件名后缀各一份，加格式只改这里 */
const UPLOAD_MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
};

const UPLOAD_EXT: Record<string, string> = {
  jpg: 'jpg',
  jpeg: 'jpg',
  png: 'png',
  webp: 'webp',
  gif: 'gif',
  svg: 'svg',
  avif: 'avif',
};

/** MIME → 扩展名；认不出按 jpg 处理（EPUB 封面绝大多数是 JPEG） */
export function extOfMime(mime: string): string {
  const m = String(mime || '').toLowerCase();
  if (m.includes('png')) return 'png';
  if (m.includes('webp')) return 'webp';
  if (m.includes('gif')) return 'gif';
  if (m.includes('svg')) return 'svg';
  if (m.includes('avif')) return 'avif';
  return 'jpg';
}

/** 缓存文件名：`<bookId>-<size>.<ext>` */
export function coverFileName(key: string, mime: string): string {
  return `${key}.${extOfMime(mime)}`;
}

/**
 * 规范化索引。坏值（数字、空 mime）直接丢弃——留着只会在读缓存时抛错。
 * 旧格式的 `file` 就是 key（当时文件无扩展名），这样老用户已经解出来的封面
 * 不会因为升级白丢一次。
 */
export function normalizeCoverIndex(raw: unknown): CoverIndex {
  if (!raw || typeof raw !== 'object') return {};
  const out: CoverIndex = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key) continue;
    if (typeof value === 'string') {
      const mime = value.trim();
      if (mime) out[key] = { mime, file: key };
      continue;
    }
    if (value && typeof value === 'object') {
      const rec = value as { mime?: unknown; file?: unknown };
      const mime = typeof rec.mime === 'string' ? rec.mime.trim() : '';
      if (!mime) continue;
      const file = typeof rec.file === 'string' && rec.file.trim() ? rec.file.trim() : key;
      out[key] = { mime, file };
    }
  }
  return out;
}

/**
 * 换数据目录后重写封面的 `meta.coverPath`（2026-11-30 review R5）。
 *
 * 迁移会把 `covers/` 整个目录复制到新位置，但数据里的路径还是旧的：
 * - 原书封面缓存路径（`<id>-<size>.<ext>`）清掉，下次重解即可；
 * - 用户上传的自定义封面（`custom-<id>.<ext>`）改成新目录路径，文件是现成的；
 * - 标记在但路径已经对不上（数据损坏 / 上次迁移留下的半截状态）：标记与
 *   路径一起清，不然界面会永远显示「自定义封面」却没有图、也没法还原。
 */
export function remapCoverPathsAfterMove(books: ReaderBook[], newDataDir: string): void {
  const dir = String(newDataDir || '').replace(/\/+$/, '');
  for (const b of books) {
    const p = b.meta.coverPath;
    if (b.meta.coverEdited === true) {
      const file = typeof p === 'string' ? p.split('/').pop() ?? '' : '';
      const prefix = `custom-${safeCoverId(b.id)}.`;
      if (file.startsWith(prefix)) {
        b.meta.coverPath = `${dir}/covers/${file}`;
      } else {
        delete b.meta.coverPath;
        delete b.meta.coverEdited;
      }
      continue;
    }
    if (p) delete b.meta.coverPath;
  }
}
