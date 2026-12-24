/* ============================================================
 * bz-reader · PDF 小图 LRU 缓存（engine/pdf/small-cache.ts）
 *
 * 扫描书一页解码后的原图约 130 MB，屏外页必须立刻还掉换成内存；可还掉之后
 * 回翻同一页又要重解 1 秒多。折中：每页画完后把画布压成 JPEG 小图（几十到
 * 几百 KB）留一份在 LRU 里，滚回来时直接解小图重画，几乎立刻出图。
 *
 * 纯数据类：不碰 DOM、不懂画布；key 由调用方按「页 + 旋转 + 缩放 + dpr」拼。
 * ============================================================ */

export interface CachedPageImage {
  /** 压缩后的小图（JPEG Blob） */
  blob: Blob;
  /** 画布内部分辨率宽高（像素） */
  width: number;
  height: number;
}

export class SmallImageCache {
  private readonly map = new Map<string, CachedPageImage>();

  constructor(private readonly maxEntries: number = 12) {}

  /** 命中会把它挪成最近使用；没有返回 null */
  get(key: string): CachedPageImage | null {
    const hit = this.map.get(key);
    if (!hit) return null;
    this.map.delete(key);
    this.map.set(key, hit);
    return hit;
  }

  /** 写入并顶掉最久没用的；同 key 覆盖后算最近使用 */
  set(key: string, value: CachedPageImage): void {
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, value);
    const limit = Math.max(1, Math.floor(Number.isFinite(this.maxEntries) ? this.maxEntries : 1));
    while (this.map.size > limit) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }

  clear(): void {
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }
}