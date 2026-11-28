/* ============================================================
 * bz-reader · PDF 加载参数（engine/pdf/load-options.ts）
 *
 * 字体与图像资源的路径都指向 Obsidian 自带的 pdf.js 资源目录：
 *   /lib/pdfjs/cmaps/           Adobe CMap（CJK 字体映射）
 *   /lib/pdfjs/standard_fonts/  Symbol / ZapfDingbats 等标准字体
 *   /lib/pdfjs/wasm/            openjpeg / qcms（JPEG2000、ICC）
 *   /lib/pdfjs/iccs/            ICC 色彩配置
 *
 * 为什么不自己打包：社区商店安装只下发 main.js / manifest / styles.css，
 * 额外资源文件不会被下载。Obsidian 1.13.4 的 viewer 用的就是这四条路径
 * （app.asar 的 viewer 配置），PDF++ 也是这么传的。
 *
 * wasm 特别注意：pdf.js 在 JPEG2000 解码失败时会 import
 * `${wasmUrl}openjpeg_nowasm_fallback.js`；wasmUrl 不传，连 JS 回退的
 * 路径都拼不出来，整页图直接失败。宿主目录里两个文件都有。
 * ============================================================ */

export const PDF_ASSET_ROOT = '/lib/pdfjs/';

export interface PdfLoadOptions {
  cMapUrl: string;
  cMapPacked: boolean;
  standardFontDataUrl: string;
  wasmUrl: string;
  iccUrl: string;
  isEvalSupported: boolean;
  useSystemFonts: boolean;
  isOffscreenCanvasSupported: boolean;
  isImageDecoderSupported: boolean;
}

/**
 * `getDocument` 的资源与安全参数。纯函数，单测直接断言路径。
 *
 * 两个 canvas 开关保持关闭：Obsidian 的 Electron 里 OffscreenCanvas 与
 * ImageDecoder 行为不保证，失败时整页 render 会直接 reject。ImageDecoder
 * 在 Chromium 下本来默认也是关的。
 */
export function pdfLoadOptions(): PdfLoadOptions {
  return {
    cMapUrl: `${PDF_ASSET_ROOT}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${PDF_ASSET_ROOT}standard_fonts/`,
    wasmUrl: `${PDF_ASSET_ROOT}wasm/`,
    iccUrl: `${PDF_ASSET_ROOT}iccs/`,
    isEvalSupported: false,
    useSystemFonts: true,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
  };
}
