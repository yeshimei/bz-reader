import { describe, expect, it } from 'vitest';
import { pdfLoadOptions } from '../src/engine/pdf/load-options';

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

  it('保持现有的安全开关', () => {
    expect(opts.isEvalSupported).toBe(false);
    expect(opts.useSystemFonts).toBe(true);
    expect(opts.isOffscreenCanvasSupported).toBe(false);
    expect(opts.isImageDecoderSupported).toBe(false);
  });
});
