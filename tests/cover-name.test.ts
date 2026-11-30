import { describe, expect, it } from 'vitest';
import type { ReaderBook } from '../src/data/schema';
import { remapCoverPathsAfterMove, safeCoverId, uploadExtFor, uploadExtFromName } from '../src/data/cover-name';

/* ── 封面文件名与上传格式（2026-11-30 review R10/R15） ──
 * safeCoverId 是最后一道防路径穿越：它会变成 covers/ 下的文件名。
 * uploadExtFor / uploadExtFromName 决定「这张图能不能原样落盘」：
 * 只放浏览器能直接显示的格式，其余（HEIC/BMP/TIFF…）必须转码，
 * 否则会存成 .jpg 却解不出来，用户看到「已替换」但封面破图。 */

describe('safeCoverId', () => {
  it('正常 id 原样返回', () => {
    expect(safeCoverId('abc-123_x')).toBe('abc-123_x');
  });

  it('路径分隔符、上跳、空格都洗成下划线', () => {
    expect(safeCoverId('../a/b c')).toBe('___a_b_c');
    expect(safeCoverId('a\\b?c')).toBe('a_b_c');
  });

  it('空 / 全非法时退回 book，不会生成空文件名', () => {
    expect(safeCoverId('')).toBe('book');
    expect(safeCoverId(null)).toBe('book');
    expect(safeCoverId('中文')).toBe('__');
  });

  it('超长 id 截到 64 位', () => {
    expect(safeCoverId('a'.repeat(200)).length).toBe(64);
  });
});

describe('uploadExtFor：能原样保存的图片类型', () => {
  it('JPEG / PNG / WebP / GIF / SVG / AVIF 原样保存', () => {
    expect(uploadExtFor('image/jpeg')).toBe('jpg');
    expect(uploadExtFor('image/png')).toBe('png');
    expect(uploadExtFor('image/webp')).toBe('webp');
    expect(uploadExtFor('image/gif')).toBe('gif');
    expect(uploadExtFor('image/svg+xml')).toBe('svg');
    expect(uploadExtFor('image/avif')).toBe('avif');
  });

  it('大小写不敏感', () => {
    expect(uploadExtFor('IMAGE/PNG')).toBe('png');
  });

  it('HEIC / BMP / TIFF / 空类型都要转码', () => {
    expect(uploadExtFor('image/heic')).toBeNull();
    expect(uploadExtFor('image/bmp')).toBeNull();
    expect(uploadExtFor('image/tiff')).toBeNull();
    expect(uploadExtFor('')).toBeNull();
  });
});

describe('uploadExtFromName：浏览器没给 MIME 时看后缀', () => {
  it('认常见后缀，jpeg 归一成 jpg', () => {
    expect(uploadExtFromName('a.JPG')).toBe('jpg');
    expect(uploadExtFromName('a.jpeg')).toBe('jpg');
    expect(uploadExtFromName('a.png')).toBe('png');
    expect(uploadExtFromName('a.svg')).toBe('svg');
  });

  it('认不出的后缀返回 null（走转码）', () => {
    expect(uploadExtFromName('a.heic')).toBeNull();
    expect(uploadExtFromName('a')).toBeNull();
    expect(uploadExtFromName('')).toBeNull();
  });
});

/* ── 换数据目录后重写封面路径（R5） ──────────────────────────────
 * 迁移会把 covers/ 整个目录复制到新位置；自定义封面的路径要跟着改，
 * 原书封面缓存路径清掉重解，坏掉的「标记在但路径对不上」一起清。 */

function bookOf(patch: Partial<ReaderBook['meta']> = {}, id = 'b1'): ReaderBook {
  return {
    id,
    meta: { title: '书名', ...patch },
    fileRef: { vaultPath: '书/一本.epub', format: 'epub' },
    reading: { position: { percent: 0 }, stats: { totalReadTime: 0, lastReadTime: 0 }, sessions: [] },
    notes: { highlights: [], excerpts: [], bookmarks: [] },
    addedAt: 1,
    updatedAt: 1,
  };
}

describe('remapCoverPathsAfterMove', () => {
  const OLD = 'bz-reader/storage';

  it('自定义封面：路径改到新目录，标记保留', () => {
    const b = bookOf({ coverEdited: true, coverPath: `${OLD}/covers/custom-b1.jpg` });
    remapCoverPathsAfterMove([b], '新目录');
    expect(b.meta.coverPath).toBe('新目录/covers/custom-b1.jpg');
    expect(b.meta.coverEdited).toBe(true);
  });

  it('原书封面缓存路径：清掉', () => {
    const b = bookOf({ coverPath: `${OLD}/covers/b1-10.jpg` });
    remapCoverPathsAfterMove([b], '新目录');
    expect(b.meta.coverPath).toBeUndefined();
  });

  it('标记在、但路径不是这本的 custom：标记一起清，别卡成永远「自定义」', () => {
    const b = bookOf({ coverEdited: true, coverPath: `${OLD}/covers/b1-10.jpg` });
    remapCoverPathsAfterMove([b], '新目录');
    expect(b.meta.coverPath).toBeUndefined();
    expect(b.meta.coverEdited).toBeUndefined();
  });

  it('别的书的 custom 文件不会被当成自己的', () => {
    const b = bookOf({ coverEdited: true, coverPath: `${OLD}/covers/custom-b10.jpg` }, 'b1');
    remapCoverPathsAfterMove([b], '新目录');
    expect(b.meta.coverPath).toBeUndefined();
    expect(b.meta.coverEdited).toBeUndefined();
  });

  it('本来就没路径的书不动', () => {
    const b = bookOf();
    remapCoverPathsAfterMove([b], '新目录');
    expect(b.meta.coverPath).toBeUndefined();
    expect(b.meta.coverEdited).toBeUndefined();
  });
});
