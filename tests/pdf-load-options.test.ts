import { describe, expect, it } from 'vitest';
import { pdfLoadOptions, resolvePdfAssetUrls } from '../src/engine/pdf/load-options';

/**
 * PDF 字体/图像资源路径。
 *
 * 这四条路径指向 Obsidian 自带的 pdf.js 资源目录（见 1.13.4 app.asar 的
 * viewer 配置）。少了它们：CJK 缺 CMap 会乱码，JPX 图没有 wasm 也加载不了
 * 同目录的 JS 回退，Symbol 一类标准字体退化成方框。
 */
describe('pdf 加载参数：宿主资源', () => {
  const opts = pdfLoadOptions();

  it('CMap / 标准字体 / wasm / ICC 都指到 Obsidian 的资源目录', () => {
    expect(opts.cMapUrl).toBe('/lib/pdfjs/cmaps/');
    expect(opts.standardFontDataUrl).toBe('/lib/pdfjs/standard_fonts/');
    expect(opts.wasmUrl).toBe('/lib/pdfjs/wasm/');
    expect(opts.iccUrl).toBe('/lib/pdfjs/iccs/');
    expect(opts.cMapPacked).toBe(true);
  });

  it('保持现有的安全开关，桌面端默认开原生解码', () => {
    expect(opts.isEvalSupported).toBe(false);
    expect(opts.useSystemFonts).toBe(true);
    expect(opts.isOffscreenCanvasSupported).toBe(true);
    expect(opts.isImageDecoderSupported).toBe(true);
  });

  it('nativeDecode=false 时关闭 OffscreenCanvas / ImageDecoder（移动端与假 Worker）', () => {
    const off = pdfLoadOptions({ nativeDecode: false });
    expect(off.isOffscreenCanvasSupported).toBe(false);
    expect(off.isImageDecoderSupported).toBe(false);
    /* 其余参数不变 */
    expect(off.cMapUrl).toBe(opts.cMapUrl);
  });

  it('resolvePdfAssetUrls 把四条路径解析成绝对 URL（真 Worker 里相对路径 fetch 会失败）', () => {
    const abs = resolvePdfAssetUrls(opts, 'app://obsidian.md/index.html');
    expect(abs.cMapUrl).toBe('app://obsidian.md/lib/pdfjs/cmaps/');
    expect(abs.standardFontDataUrl).toBe('app://obsidian.md/lib/pdfjs/standard_fonts/');
    expect(abs.wasmUrl).toBe('app://obsidian.md/lib/pdfjs/wasm/');
    expect(abs.iccUrl).toBe('app://obsidian.md/lib/pdfjs/iccs/');
    expect(abs.cMapPacked).toBe(true);
    expect(abs.isEvalSupported).toBe(false);
    expect(abs.isImageDecoderSupported).toBe(opts.isImageDecoderSupported);
  });

  it('resolvePdfAssetUrls 遇到非法 base 时原样返回', () => {
    const bad = resolvePdfAssetUrls(opts, 'not a url');
    expect(bad.cMapUrl).toBe('/lib/pdfjs/cmaps/');
  });
});