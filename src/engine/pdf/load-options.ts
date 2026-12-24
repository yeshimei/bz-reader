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

export interface PdfLoadOptionsInput {
  /**
   * 是否启用浏览器原生图像解码（OffscreenCanvas / ImageDecoder）。
   *
   * 默认开：桌面端真 Worker 下已真机验证过，RGB / 灰度 JPEG 页由 Chromium
   * 原生解码（比纯 JS 快数倍），画面与关闭时逐像素一致；CMYK 4 分量 JPEG
   * 会被 pdf.js 自己的保护逻辑挡回 JS 解码（Chromium 原生解码对这类扫描页
   * 会出全黑，不能放过去）。移动端与退回主线程假 Worker 时传 false 保守处理。
   */
  nativeDecode?: boolean;
}

/**
 * `getDocument` 的资源与安全参数。纯函数，单测直接断言路径。
 */
export function pdfLoadOptions(input: PdfLoadOptionsInput = {}): PdfLoadOptions {
  const nativeDecode = input.nativeDecode !== false;
  return {
    cMapUrl: `${PDF_ASSET_ROOT}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${PDF_ASSET_ROOT}standard_fonts/`,
    wasmUrl: `${PDF_ASSET_ROOT}wasm/`,
    iccUrl: `${PDF_ASSET_ROOT}iccs/`,
    isEvalSupported: false,
    useSystemFonts: true,
    isOffscreenCanvasSupported: nativeDecode,
    isImageDecoderSupported: nativeDecode,
  };
}

/**
 * 把四条资源路径解析成绝对 URL（纯函数）。
 *
 * 真 Worker 的脚本来自 `blob:app://obsidian.md/<uuid>`：Worker 里 `fetch`
 * 相对路径（`/lib/pdfjs/...`）会直接 `Failed to parse URL`，CMap / 标准字体 /
 * wasm / ICC 全部加载失败。主线程走相对路径没问题，所以只在真 Worker 模式下
 * 用这份绝对化后的参数。
 */
export function resolvePdfAssetUrls(opts: PdfLoadOptions, baseHref: string): PdfLoadOptions {
  const abs = (url: string): string => {
    try {
      return new URL(url, baseHref).href;
    } catch {
      return url;
    }
  };
  return {
    ...opts,
    cMapUrl: abs(opts.cMapUrl),
    standardFontDataUrl: abs(opts.standardFontDataUrl),
    wasmUrl: abs(opts.wasmUrl),
    iccUrl: abs(opts.iccUrl),
  };
}