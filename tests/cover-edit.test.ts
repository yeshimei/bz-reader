import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareCoverImage } from '../src/shell/cover-edit';

/* ── 上传封面的预处理（2026-11-30 review R10/R14/R18） ──
 * 三条底线：
 *   1. 浏览器能直接显示的格式、体积不大：原样存（不重编码，免得把好图压坏）；
 *   2. 认不出的格式（HEIC/BMP/TIFF…）必须转码，解不开就拒收，不能假装 jpg；
 *   3. 超大源文件在读进内存之前就拒掉，手机上 100MB 的图直接 arrayBuffer 会 OOM。
 * 转码本身要 Image/canvas，node 里跑不了：这里只验证「走没走转码 / 拒收」这条分叉。 */

function fakeFile(size: number, type: string, name: string, bytes = new Uint8Array([1, 2, 3])): File {
  return {
    size,
    type,
    name,
    arrayBuffer: vi.fn(async () => bytes.buffer as ArrayBuffer),
  } as unknown as File;
}

beforeEach(() => {
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:cover/source');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('prepareCoverImage', () => {
  it('已知格式的小图原样返回，扩展名按真实类型', async () => {
    const out = await prepareCoverImage(fakeFile(3, 'image/png', '封面.png'));
    expect(out).toEqual({ buf: expect.any(ArrayBuffer), ext: 'png' });
  });

  it('浏览器没给 MIME 时按后缀判断', async () => {
    const out = await prepareCoverImage(fakeFile(3, '', '封面.webp'));
    expect(out?.ext).toBe('webp');
  });

  /* HEIC 这类 node 里解不开：以前会原样返回被命名成 .jpg，书架破图。
     现在必须走转码，解不开就返回 null（提示换一张）。 */
  it('认不出的格式转码失败时返回 null，不再原样存', async () => {
    const out = await prepareCoverImage(fakeFile(3, 'image/heic', 'IMG_0001.HEIC'));
    expect(out).toBeNull();
  });

  it('超过源文件上限直接在读内存之前拒掉', async () => {
    const file = fakeFile(41 * 1024 * 1024, 'image/png', '巨大.png');
    const out = await prepareCoverImage(file);
    expect(out).toBeNull();
    expect(file.arrayBuffer).not.toHaveBeenCalled();
  });

  it('非图片、空文件都拒', async () => {
    expect(await prepareCoverImage(fakeFile(3, 'application/pdf', 'a.pdf'))).toBeNull();
    expect(await prepareCoverImage(fakeFile(0, 'image/png', '空.png'))).toBeNull();
  });
});
