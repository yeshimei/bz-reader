/* ============================================================
 * bz-reader · PDF 文档封装（engine/pdf/document.ts）
 *
 * 把 pdf.js 的 PDFDocumentProxy 收成「只做 PDF 该做的事」的一层：
 * 页尺寸、页文本、目录、元数据、渲染。视图层不直接碰 pdf.js。
 *
 * 三条约定：
 *  1. **页号一律 1 基**：对外 API 全用 1 基，内部减一。书架的「第几页」、
 *     深链 `#page=12`、状态栏都按人话走，只在 getPage 前 -1。
 *  2. **文本按页缓存**：一页几万字的大页不重复解析；搜索/朗读/导出共用。
 *  3. **渲染可取消**：滚动时旧页的渲染任务必须能 cancel，否则翻得快会
 *     把主线程排满。
 * ============================================================ */

import { Platform } from 'obsidian';
import { t } from '../../i18n';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { loadPdfjs } from './pdfjs';
import { pdfLoadOptions, resolvePdfAssetUrls } from './load-options';
import { createPdfWorker, installFakePdfWorker, type PdfWorkerHost } from './pdf-worker';
import { pagesToEvict } from './page-cache';
import { mapPdfOutline, synthPdfToc, type PdfTocItem } from './outline';
import { rotateNormRect } from './locator';
import { mapFileAnnots, type PdfFileAnnot } from './annots';
import { labelsFromPdf } from './pagelabels';
import { cleanPdfMeta, pageTextLayoutOf, type PdfPageTextLayout, type PdfTextItemLike } from './text';
import { ocrPageTextLayout, type OcrPage } from './ocr';
import { paintOcrTextLayer } from './ocr-layer';

export interface PdfPageSize {
  /** 1 缩放下的 CSS 像素宽高（已含页面旋转） */
  width: number;
  height: number;
}

export interface PdfDocMeta {
  title?: string;
  author?: string;
  subject?: string;
  keywords?: string;
  creator?: string;
  producer?: string;
  creationDate?: string;
}

/** pdf.js RenderTask 的最小面：视图层只需要取消与等待 */
export interface PdfRenderTask {
  promise: Promise<void>;
  cancel: () => void;
}

/** 页面里的一个可点区域（内部链接）。rect 已换成「左上原点、0..1 比例」 */
export interface PdfPageLink {
  rect: { left: number; top: number; width: number; height: number };
  /** 目标页（1 基）；0 = 只有外部 URL，跳不了页 */
  page: number;
  url: string;
}

/** pdf.js 注解的最小面：只取链接需要的四个字段 */
interface PdfAnnotLike {
  subtype?: string;
  rect?: unknown;
  dest?: unknown;
  url?: unknown;
}

function textOf(value: unknown): string {
  return cleanPdfMeta(value);
}

/** 同时保留的 PDFPageProxy 上限。扫描书一页解码后几十 MB，不设上限内存会单调涨。
 *  一页画完就会立刻 cleanup（见 view 的 paintPage），这里只兜住「还没画完、
 *  正在排队」的页，留 3 页够当前屏 + 预加载用。 */
const MAX_PAGE_PROXIES = 3;

export class PdfDocument {
  readonly numPages: number;

  private readonly pages = new Map<number, Promise<unknown>>();
  /** 页面代理的访问顺序（最久未用在前），供 cleanupPages 淘汰 */
  private pageOrder: number[] = [];
  private readonly texts = new Map<number, PdfPageTextLayout>();
  /** 识别过的页（扫描件）。有它就压过 pdf.js 的空文字层 */
  private readonly ocrPages = new Map<number, OcrPage>();
  /** 识别页的文本布局缓存：一页几十行，每次朗读/搜索都重算会卡 */
  private readonly ocrTexts = new Map<number, PdfPageTextLayout>();
  private readonly sizes = new Map<number, PdfPageSize>();
  private readonly links = new Map<string, PdfPageLink[]>();
  private readonly fileAnnots = new Map<string, PdfFileAnnot[]>();
  private labels: string[] | null | undefined;
  private tocCache: PdfTocItem[] | null = null;
  private metaCache: PdfDocMeta | null = null;
  private destroyed = false;

  private constructor(
    private readonly pdf: PDFDocumentProxy,
    /** 真 Worker 句柄：销毁文档时一并终止；假 Worker / 测试构造时为 null */
    private readonly workerHandle: PdfWorkerHost | null = null,
  ) {
    this.numPages = pdf.numPages;
  }

  static async load(data: Uint8Array): Promise<PdfDocument> {
    const lib = await loadPdfjs();
    /* 桌面端优先真 Worker：解码挪出主线程，滚动加载新页不再冻住 UI。
       建不起来（移动端 CSP / 旧内核 / 构造异常）退回主线程假 Worker——老路径最稳。 */
    const handle = createPdfWorker(lib);
    if (!handle) {
      /* 假 Worker 加载失败也不在这里拦：真正的报错交给 getDocument，按打开失败文案走 */
      await installFakePdfWorker().catch(() => undefined);
    }
    const baseOptions = pdfLoadOptions({ nativeDecode: !!handle });
    /* 真 Worker 的脚本在 blob: URL 下，相对资源路径会 Failed to parse URL，
       四条资源路径必须换成绝对 URL；假 Worker 在主线程跑，相对路径照旧。 */
    const loadOptions =
      handle && typeof location !== 'undefined'
        ? resolvePdfAssetUrls(baseOptions, location.href)
        : baseOptions;
    /* data 会被 pdf.js 接管（可能 transfer 走）：调用方给完就别再用这块内存。
       反过来，调用方也别再额外复制一份——一本 300 MB 的扫描件复制一次就是
       多占 300 MB，手机端正好卡在内存红线上。 */
    let task: ReturnType<typeof lib.getDocument>;
    try {
      task = lib.getDocument({
        data,
        ...loadOptions,
        ...(handle ? { worker: handle.worker } : {}),
        /* 字体 / CMap / wasm / ICC 都走宿主资源路径（见 load-options.ts）：
           商城安装只下发三件套，插件目录放不下这几 MB 的映射与解码器；
           Obsidian 自己 viewer 用的就是同一组 /lib/pdfjs/ 路径。 */
      } as unknown as Parameters<typeof lib.getDocument>[0]);
    } catch (err) {
      handle?.terminate();
      throw err;
    }
    const pdf = await task.promise.catch((err: unknown) => {
      handle?.terminate();
      /* 加密 PDF 与坏文件在这里各给一句人话：pdf.js 抛的是 PasswordException /
         InvalidPDFException，把原始报错直接丢到失败页上，用户看到的是
         「No password given」这种英文栈信息。 */
      const name = (err as { name?: string } | null)?.name ?? '';
      if (name === 'PasswordException') throw new Error(t('pdf.err.password'));
      if (name === 'InvalidPDFException') throw new Error(t('pdf.err.broken'));
      throw err;
    });
    return new PdfDocument(pdf, handle);
  }

  private async page(page: number): Promise<import('pdfjs-dist').PDFPageProxy> {
    const n = Math.min(Math.max(1, Math.floor(page)), this.numPages);
    /* 访问顺序：淘汰时按「最久未用」清，当前屏由调用方 keep 住 */
    const at = this.pageOrder.indexOf(n);
    if (at >= 0) this.pageOrder.splice(at, 1);
    this.pageOrder.push(n);
    let hit = this.pages.get(n);
    if (!hit) {
      hit = this.pdf.getPage(n);
      this.pages.set(n, hit);
    }
    return (await hit) as import('pdfjs-dist').PDFPageProxy;
  }

  /**
   * 清掉当前屏之外的页面代理。
   *
   * 视图层滚出屏幕后调用；`PDFPageProxy.cleanup()` 会把解析结果和图片
   * 还给 GC。文字、尺寸、链接缓存保留——那些很小，搜索还要用。
   */
  cleanupPages(keep: ReadonlySet<number>): void {
    if (this.destroyed) return;
    const evict = pagesToEvict(this.pageOrder, keep, MAX_PAGE_PROXIES);
    if (!evict.length) return;
    for (const n of evict) {
      const hit = this.pages.get(n);
      this.pages.delete(n);
      if (hit) this.releaseProxy(hit);
      for (const key of [...this.links.keys()]) {
        if (key.startsWith(`${n}@`)) this.links.delete(key);
      }
      for (const key of [...this.fileAnnots.keys()]) {
        if (key.startsWith(`${n}@`)) this.fileAnnots.delete(key);
      }
    }
    this.pageOrder = this.pageOrder.filter((n) => this.pages.has(n));
  }

  /**
   * 一页画完（或一次性渲染用完）立刻把它解码出来的大对象还回去。
   *
   * pdf.js 会把整页解码图缓存在页面代理的 `objs` 里：这本 5000×6800 的扫描
   * 书一页约 55 MB，留 12 页就是 660 MB。画布上已经有像素了，这些对象留着
   * 只是占内存；缩放 / 回翻要重画时 pdf.js 会按需重新解析，不影响已画好的页。
   * 正在渲染时 pdf.js 的 cleanup 会自己放弃（返回 false），不会打断渲染。
   */
  cleanupPage(page: number): void {
    if (this.destroyed) return;
    const n = Math.min(Math.max(1, Math.floor(page)), this.numPages);
    const hit = this.pages.get(n);
    if (!hit) return;
    this.releaseProxy(hit);
  }

  private releaseProxy(hit: Promise<unknown>): void {
    void hit
      .then((p) => (p as { cleanup?: () => unknown }).cleanup?.())
      .catch(() => {
        /* 已经销毁 / 正在渲染：cleanup 失败不影响看图 */
      });
  }

  async getPageSize(page: number): Promise<PdfPageSize> {
    const n = Math.min(Math.max(1, Math.floor(page)), this.numPages);
    const cached = this.sizes.get(n);
    if (cached) return cached;
    const p = await this.page(n);
    const vp = p.getViewport({ scale: 1 });
    const size = { width: Math.max(1, vp.width), height: Math.max(1, vp.height) };
    this.sizes.set(n, size);
    return size;
  }

  /**
   * 页文本与文字层映射。失败返回空：一页解析失败不该拖垮搜索。
   *
   * 搜索要用 `layerIndex` 把「页文本里的下标」换成「文字层里的下标」——
   * 划线与页内高亮都按后者还原，两套下标差在补出来的那些空格上。
   */
  async getTextLayout(page: number): Promise<PdfPageTextLayout> {
    const n = Math.min(Math.max(1, Math.floor(page)), this.numPages);
    /* 识别过的页压过 pdf.js：扫描页的 pdf.js 文本是空的，不压就永远取不到字 */
    const ocr = this.ocrPages.get(n);
    if (ocr) return this.ocrLayoutOf(n, ocr);
    const cached = this.texts.get(n);
    if (cached !== undefined) return cached;
    try {
      const p = await this.page(n);
      const content = await p.getTextContent();
      const layout = pageTextLayoutOf((content?.items ?? []) as PdfTextItemLike[]);
      this.texts.set(n, layout);
      return layout;
    } catch {
      const empty: PdfPageTextLayout = { text: '', layerIndex: [] };
      this.texts.set(n, empty);
      return empty;
    }
  }

  /** 识别页的文本布局（算一次缓存住：一页几十行，朗读/搜索会反复取） */
  private ocrLayoutOf(n: number, ocr: OcrPage): PdfPageTextLayout {
    const hit = this.ocrTexts.get(n);
    if (hit) return hit;
    const layout = ocrPageTextLayout(ocr);
    this.ocrTexts.set(n, layout);
    return layout;
  }

  /** 页文本（已归一空白） */
  async getText(page: number): Promise<string> {
    return (await this.getTextLayout(page)).text;
  }

  /** 已解析过的页文本（同步取，供 currentText 用）。识别页同样优先 */
  cachedText(page: number): string {
    const n = Math.min(Math.max(1, Math.floor(page)), this.numPages);
    const ocr = this.ocrPages.get(n);
    if (ocr) return this.ocrLayoutOf(n, ocr).text;
    return this.texts.get(n)?.text ?? '';
  }

  /* ─────────── 扫描页识别（OCR） ─────────── */

  /** 灌入整本的识别结果（开书时一次）。传空 = 清掉 */
  setOcrPages(pages: Readonly<Record<string, OcrPage>> | null | undefined): void {
    this.ocrPages.clear();
    this.ocrTexts.clear();
    for (const [key, value] of Object.entries(pages ?? {})) {
      const n = Number(key);
      if (!value || !Number.isFinite(n) || n < 1) continue;
      this.ocrPages.set(Math.floor(n), value);
    }
  }

  /** 单页识别完成：替换这一页，别的页不动 */
  setOcrPage(page: number, ocr: OcrPage | null): void {
    const n = Math.min(Math.max(1, Math.floor(page)), this.numPages);
    if (ocr) this.ocrPages.set(n, ocr);
    else this.ocrPages.delete(n);
    this.ocrTexts.delete(n);
  }

  ocrOf(page: number): OcrPage | null {
    const n = Math.min(Math.max(1, Math.floor(page)), this.numPages);
    return this.ocrPages.get(n) ?? null;
  }

  /** 已识别的页数（界面写「已认 12 / 278 页」） */
  get ocrPageCount(): number {
    return this.ocrPages.size;
  }

  /**
   * 这一页有没有可造层的识别结果。
   *
   * 只有 `layout: true` 才算：模型没给坐标时文字虽然有，但铺不回页面上——
   * 硬铺会让划线落到别的行，那比不能划更糟。
   */
  hasOcrLayout(page: number): boolean {
    return this.ocrOf(page)?.layout === true;
  }

  /**
   * 这一页的文字**已知**为空（解析过、没字）。
   *
   * 排版面板据此决定要不要露出「识别本页」：还没解析过的页返回 false，
   * 面板上不出现那一行——在没渲染出来的页上点识别，用户其实是看不见结果的。
   */
  textKnownEmpty(page: number): boolean {
    const n = Math.min(Math.max(1, Math.floor(page)), this.numPages);
    if (this.ocrPages.has(n)) return false;
    const hit = this.texts.get(n);
    return hit !== undefined && !hit.text.trim();
  }

  async getMetadata(): Promise<PdfDocMeta> {
    if (this.metaCache) return this.metaCache;
    let info: Record<string, unknown> = {};
    let metadata: { get?: (key: string) => unknown } | null = null;
    try {
      const got = await this.pdf.getMetadata();
      info = (got?.info ?? {}) as Record<string, unknown>;
      metadata = got?.metadata ?? null;
    } catch {
      /* 坏元数据不影响打开 */
    }
    const pick = (key: string): string => {
      try {
        return textOf(metadata?.get?.(key));
      } catch {
        return '';
      }
    };
    const meta: PdfDocMeta = {
      title: pick('dc:title') || textOf(info.Title),
      author: pick('dc:creator') || textOf(info.Author),
      subject: pick('dc:description') || textOf(info.Subject),
      keywords: textOf(info.Keywords),
      creator: pick('xmp:CreatorTool') || textOf(info.Creator),
      producer: textOf(info.Producer),
      creationDate: pick('xmp:CreateDate') || textOf(info.CreationDate),
    };
    this.metaCache = meta;
    return meta;
  }

  async getToc(): Promise<PdfTocItem[]> {
    if (this.tocCache) return this.tocCache;
    /** 大纲节点的最小面：dest 指向页，items 是子树 */
    type RawNode = { title?: string; dest?: unknown; items?: RawNode[] };
    let outline: RawNode[] = [];
    try {
      const raw = (await this.pdf.getOutline()) as unknown;
      outline = Array.isArray(raw) ? (raw as RawNode[]) : [];
    } catch {
      outline = [];
    }
    if (!outline.length) {
      this.tocCache = synthPdfToc(this.numPages);
      return this.tocCache;
    }
    /* dest 可能是命名目标（字符串）或 [页引用, ...]，都要异步解析；
       mapPdfOutline 是同步的，所以先把 dest → 页号全部算好。 */
    const resolved = new Map<unknown, number | null>();
    const walk = async (nodes: RawNode[]): Promise<void> => {
      for (const node of nodes) {
        if (node.dest !== undefined && node.dest !== null && !resolved.has(node.dest)) {
          resolved.set(node.dest, await this.resolveDest(node.dest));
        }
        if (node.items?.length) await walk(node.items);
      }
    };
    await walk(outline);
    this.tocCache = mapPdfOutline(outline, (dest) => resolved.get(dest) ?? null);
    return this.tocCache;
  }

  private async resolveDest(dest: unknown): Promise<number | null> {
    try {
      let explicit: unknown[] | null = null;
      if (typeof dest === 'string') explicit = await this.pdf.getDestination(dest);
      else if (Array.isArray(dest)) explicit = dest;
      if (!explicit?.length) return null;
      const index = await this.pdf.getPageIndex(explicit[0] as never);
      return Number.isFinite(index) ? index + 1 : null;
    } catch {
      return null;
    }
  }

  /**
   * 书的页码标签（`/PageLabels`）。
   *
   * 论文常见「前置页 i–xii、正文从 1 重新数」。返回 null = 这本没有页标签
   * （或整本都和物理页号一样），调用方退回物理页号即可。
   */
  async getPageLabels(): Promise<string[] | null> {
    if (this.labels !== undefined) return this.labels;
    try {
      this.labels = labelsFromPdf(await this.pdf.getPageLabels());
    } catch {
      this.labels = null;
    }
    return this.labels;
  }

  /**
   * 文件里自带的标注（别的软件画的高亮、下划线、便签）。
   *
   * 和 `getLinks` 一样按「页 + 旋转角」缓存：`rect` / `quadPoints` 是未旋转的
   * 用户坐标，页面一转，同一份数据算出来的比例就完全不同了。
   */
  async getFileAnnots(page: number, extraRotation = 0): Promise<PdfFileAnnot[]> {
    const n = Math.min(Math.max(1, Math.floor(page)), this.numPages);
    try {
      const p = await this.page(n);
      const rotate = rotationOf(p, extraRotation);
      const key = `${n}@${rotate}`;
      const cached = this.fileAnnots.get(key);
      if (cached) return cached;
      /* 分母用未旋转的 MediaBox：getViewport 的宽高已含 /Rotate，
         拿它当分母会把横置页的标注全部算错位（和链接同一个坑） */
      const box = p.view ?? [0, 0, 612, 792];
      const annots = (await p.getAnnotations({ intent: 'display' })) as unknown[];
      const out = mapFileAnnots(annots, { box, rotation: rotate });
      this.fileAnnots.set(key, out);
      return out;
    } catch {
      return [];
    }
  }

  /**
   * 把一页画进 canvas。`cssScale` 是页面在屏幕上的缩放，`dpr` 只用来提
   * 高画布内部分辨率——文字层仍按 cssScale 摆，两者不能混。
   */
  async renderPage(
    page: number,
    canvas: HTMLCanvasElement,
    cssScale: number,
    dpr = 1,
    extraRotation = 0,
  ): Promise<PdfRenderTask> {
    const p = await this.page(page);
    /* 高 DPI 走「viewport 直接放大」，不用 render 的 transform 参数：
       transform 会与 pdf.js 内部的 viewport.transform 叠乘，叠错时整页
       空白且不抛错。文字层仍按 cssScale 摆，与 canvas 的 CSS 尺寸对齐。 */
    const rotation = rotationOf(p, extraRotation);
    const base = p.getViewport({ scale: cssScale, rotation });
    /* 画布分辨率预算（#1 修复）：移动端（尤其 iOS Safari）2D canvas 在总像素
       过大时**不报错、直接整页空白**，所以移动端套更保守的边长/总像素上限；
       超预算就压低像素倍率 ratio，最低 1（宁可糊一点也不要白屏）。 */
    const budget = canvasBudget({ cssWidth: base.width, cssHeight: base.height, dpr, mobile: detectMobile() });
    const ratio = budget.ratio;
    const viewport = p.getViewport({ scale: cssScale * ratio, rotation });
    canvas.width = budget.width;
    canvas.height = budget.height;
    /* 文字层按 cssScale 摆（base 即 CSS 显示尺寸），不受 ratio 影响，不能跟着变 */
    canvas.style.width = `${Math.max(1, Math.round(base.width))}px`;
    canvas.style.height = `${Math.max(1, Math.round(base.height))}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas 2d 不可用');
    /* 只传 canvasContext（pdf.js 默认 canvas = canvasContext.canvas）。
       多传一个 canvas 参数会让依赖追踪器走另一条分支；foliate 的 PDF
       实现就是只传 canvasContext，这条路径最稳。 */
    const task = p.render({ canvasContext: ctx, viewport } as unknown as Parameters<typeof p.render>[0]);
    return task;
  }

  /** 在容器里铺透明文字层（选择、搜索高亮、朗读都靠它） */
  async renderTextLayer(
    page: number,
    container: HTMLElement,
    cssScale: number,
    extraRotation = 0,
  ): Promise<void> {
    const p = await this.page(page);
    /* 文字层的旋转必须和 canvas 完全一致，差 90 度就是「字和画错位」 */
    const rotation = rotationOf(p, extraRotation);
    const viewport = p.getViewport({ scale: cssScale, rotation });
    /* 识别过的页用自己的层：pdf.js 在这页一个字都没有，调它只会得到空壳，
       于是「拖动 = 框选」永远不变成「拖动 = 划词」。
       viewport 尺寸只是兜底：文字层铺在容器里，容器与画布同铺满页框，
       摆放一律以容器自己量到的尺寸为准（见 ocr-layer.ts）。 */
    const ocr = this.ocrOf(page);
    if (ocr?.layout) {
      paintOcrTextLayer(container, ocr, { width: viewport.width, height: viewport.height }, rotation);
      return;
    }
    const lib = await loadPdfjs();
    /* pdf.js 4 的文字层靠 `--total-scale-factor` 算字号：
         --text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size))
         font-size: calc(var(--text-scale-factor) * var(--font-height))
       只给 3.x 时代的 `--scale-factor` 等于没给：calc 里引用未定义变量，
       整条声明作废，字号退回继承的 15px——于是字号永远不随缩放变，
       而页面元素和画布都在变，划线/反链/搜索命中就整体错位。
       两个都写：3.x 与 4.x 各认一个，互不影响。 */
    container.style.setProperty('--total-scale-factor', String(cssScale));
    container.style.setProperty('--scale-factor', String(cssScale));
    const layer = new lib.TextLayer({
      textContentSource: await p.getTextContent(),
      container,
      viewport,
    });
    await layer.render();
  }

  /** 封面：首页按宽度缩放的位图。取不到返回 null */
  async renderCover(maxWidth = 600): Promise<Blob | null> {
    return this.renderThumb(1, maxWidth);
  }

  /**
   * 页面里的超链接（目录跳转、交叉引用）。
   *
   * PDF 的 `annot.rect` 是**未旋转**的用户坐标：原点在左下、单位是 pt。
   * 这里换算成「左上原点、0..1 比例」，再按页面实际旋转角转一次，
   * 视图层套百分比就能画。目标页解析失败（外部 URL、坏 dest）返回 page=0。
   */
  async getLinks(page: number, extraRotation = 0): Promise<PdfPageLink[]> {
    const n = Math.min(Math.max(1, Math.floor(page)), this.numPages);
    const out: PdfPageLink[] = [];
    try {
      const p = await this.page(n);
      const rotate = rotationOf(p, extraRotation);
      const key = `${n}@${rotate}`;
      const cached = this.links.get(key);
      if (cached) return cached;
      /* 分母必须用未旋转的 MediaBox/CropBox：getViewport 的宽高已经含 /Rotate，
         拿它当分母会把横置页的链接全部算错位 */
      const box = p.view ?? [0, 0, 612, 792];
      const bw = Math.max(1, box[2] - box[0]);
      const bh = Math.max(1, box[3] - box[1]);
      const annots = (await p.getAnnotations({ intent: 'display' })) as PdfAnnotLike[];
      for (const annot of annots) {
        if (annot?.subtype !== 'Link') continue;
        const r = Array.isArray(annot.rect) ? annot.rect : null;
        if (!r || r.length !== 4) continue;
        const target = await this.resolveLinkPage(annot);
        const url = typeof annot.url === 'string' ? annot.url : '';
        if (!target && !url) continue;
        const [x1, y1, x2, y2] = r.map((v) => Number(v) || 0);
        const left = Math.min(x1, x2);
        const right = Math.max(x1, x2);
        const bottom = Math.min(y1, y2);
        const top = Math.max(y1, y2);
        const raw = {
          left: (left - box[0]) / bw,
          top: 1 - (top - box[1]) / bh,
          width: (right - left) / bw,
          height: (top - bottom) / bh,
        };
        if (!(raw.width > 0.0005 && raw.height > 0.0005)) continue;
        out.push({ rect: rotateNormRect(raw, rotate), page: target, url });
      }
      this.links.set(key, out);
    } catch {
      /* 链接是锦上添花：解析失败只会少几个热区，不该影响看页 */
    }
    return out;
  }

  /** 链接的 dest 可能是字符串（要再查一次）也可能是数组；解不出返回 0 */
  private async resolveLinkPage(annot: PdfAnnotLike): Promise<number> {
    const dest = annot.dest;
    if (!dest) return 0;
    try {
      const explicit = typeof dest === 'string' ? await this.pdf.getDestination(dest) : dest;
      if (!Array.isArray(explicit) || !explicit.length) return 0;
      const ref = explicit[0] as { num?: number; gen?: number } | number | null;
      if (ref && typeof ref === 'object') {
        const index = await this.pdf.getPageIndex(ref as never);
        return Number.isFinite(index) ? index + 1 : 0;
      }
      if (typeof ref === 'number') return Math.max(0, Math.floor(ref) + 1);
    } catch {
      /* 坏的 dest 很常见，静默 */
    }
    return 0;
  }

  /**
   * 高清位图（导出当前页用）。scale 是相对页面原始尺寸的倍数。
   * 和 renderThumb 分开：那个是 JPEG 0.82 的小图，导出的图要存进库里给人看。
   */
  async renderPng(page: number, scale = 2): Promise<Blob | null> {
    const target = Math.max(1, Math.min(this.numPages, Math.floor(page)));
    try {
      const canvas = createEl('canvas');
      const task = await this.renderPage(target, canvas, Math.max(0.5, Math.min(4, scale)), 1);
      await task.promise;
      return await new Promise<Blob | null>((resolve) => {
        try {
          canvas.toBlob((blob) => resolve(blob), 'image/png');
        } catch {
          resolve(null);
        }
      });
    } catch {
      return null;
    } finally {
      /* 导出用的画布用完就扔，别让这一页的解码图留在页面代理里 */
      this.cleanupPage(target);
    }
  }

  /**
   * 识别用的位图：按**用户在屏幕上看到的方向**出图，JPEG。
   *
   * 为什么方向跟着视图走：扫描件常见「页存横了、元数据没写」的情况，模型
   * 看一张横躺的正文会认得很差。出图时按 `rotation` 摆正（0..1 坐标随之是
   * 「显示方向」的），调用方识别完用 `rotateNormRect(rect, -rotation)` 反算回
   * 未旋转坐标再存——渲染那一步会按当前角度再转回来，两头对得上。
   */
  async renderImage(
    page: number,
    maxWidth = 1600,
    rotation = 0,
  ): Promise<{ blob: Blob; width: number; height: number } | null> {
    const target = Math.max(1, Math.min(this.numPages, Math.floor(page)));
    try {
      const size = await this.getPageSize(target);
      const scale = Math.min(3, Math.max(0.5, (Number(maxWidth) || 1600) / Math.max(1, size.width)));
      const canvas = createEl('canvas');
      const task = await this.renderPage(target, canvas, scale, 1, rotation);
      await task.promise;
      const blob = await new Promise<Blob | null>((resolve) => {
        try {
          canvas.toBlob((out) => resolve(out), 'image/jpeg', 0.86);
        } catch {
          resolve(null);
        }
      });
      if (!blob) return null;
      /* 像素宽高一起带出去：外部 OCR 服务回的是像素坐标，没有它算不出比例 */
      return { blob, width: canvas.width, height: canvas.height };
    } catch {
      return null;
    } finally {
      /* OCR 出图是一次性的：用完把这一页的解码图还掉 */
      this.cleanupPage(target);
    }
  }

  /** 任意一页的缩略图（悬浮预览用）；取不到返回 null，别把整条链路拖挂 */
  async renderThumb(page: number, maxWidth = 600): Promise<Blob | null> {
    const target = Math.max(1, Math.min(this.numPages, Math.floor(page)));
    try {
      const size = await this.getPageSize(target);
      const scale = Math.min(2, Math.max(0.05, maxWidth / Math.max(1, size.width)));
      const canvas = createEl('canvas');
      const task = await this.renderPage(target, canvas, scale, 1);
      await task.promise;
      return await new Promise<Blob | null>((resolve) => {
        try {
          canvas.toBlob((blob) => resolve(blob), 'image/jpeg', 0.82);
        } catch {
          resolve(null);
        }
      });
    } catch {
      return null;
    } finally {
      /* 缩略图面板一开就成排出图：每张画完都把页面的解码图还掉，面板翻过去
         几十页也不会攒出几百 MB */
      this.cleanupPage(target);
    }
  }

  async destroy(): Promise<void> {
    if (this.destroyed) return;
    this.destroyed = true;
    this.pages.clear();
    this.pageOrder = [];
    this.texts.clear();
    this.ocrPages.clear();
    this.ocrTexts.clear();
    this.sizes.clear();
    this.links.clear();
    this.fileAnnots.clear();
    try {
      await this.pdf.destroy();
    } catch {
      /* 已经销毁过就算了 */
    }
    /* 真 Worker 线程与 blob URL 要跟着文档一起收掉，不然每开一本书漏一条线程 */
    try {
      this.workerHandle?.terminate();
    } catch {
      /* 已终止 */
    }
  }
}

/**
 * 画布分辨率预算（纯函数，便于单测）。
 *
 * 桌面端沿用旧逻辑：边长上限 8192、总像素约 6.7e7。移动端（iOS Safari 尤甚）
 * 2D canvas 在总像素过大时**不报错、直接整页空白**，所以移动端套更保守的
 * 边长上限（4096）与总像素预算（约 16e6）——两者任一超限就把像素倍率 `ratio`
 * 往下压，最低 1（宁可糊一点也不要白屏）。
 *
 * 返回的 `width/height` 是 canvas 内部分辨率；`ratio` 是相对 CSS 显示尺寸
 * 的实际倍率：文字层不乘它，只还原到 CSS 尺寸（`base`）。
 */
export interface CanvasBudgetInput {
  /** 页面在屏幕上的 CSS 像素宽高（已含旋转与缩放，即 getViewport({ scale: cssScale }) 的结果） */
  cssWidth: number;
  cssHeight: number;
  /** 设备像素比；只用来提高内部分辨率，最低按 1 算 */
  dpr: number;
  /** 是否移动端：移动端套更保守的边长 / 总像素上限 */
  mobile?: boolean;
}

export interface CanvasBudget {
  /** 实际像素倍率（1 ≤ ratio ≤ dpr），必要时为压到预算内而低于 dpr */
  ratio: number;
  /** canvas.width（内部分辨率） */
  width: number;
  /** canvas.height（内部分辨率） */
  height: number;
}

export function canvasBudget(input: CanvasBudgetInput): CanvasBudget {
  const { cssWidth, cssHeight, dpr = 1, mobile = false } = input;
  const w = Math.max(1, cssWidth);
  const h = Math.max(1, cssHeight);
  // 移动端边长上限 4096、桌面 8192；移动端总像素约 16e6、桌面约 6.7e7
  const maxSide = mobile ? 4096 : 8192;
  const maxPixels = mobile ? 16e6 : 6.7e7;
  // 先按设备像素比提清晰度，再被「边长上限」和「总像素预算」两个约束夹住
  const sideCap = maxSide / Math.max(1, Math.max(w, h));
  const pxCap = Math.sqrt(maxPixels / Math.max(1, w * h));
  const ratio = Math.max(1, Math.min(Math.max(1, dpr), sideCap, pxCap));
  const width = Math.max(1, Math.floor(w * ratio));
  const height = Math.max(1, Math.floor(h * ratio));
  return { ratio, width, height };
}

/* 移动端判定交给宿主：Platform.isMobile 覆盖 iOS / Android / 手机版桌面壳，
   比嗅 UA 准，也是上架 lint 唯一认的写法（obsidianmd/platform）。
   注意它必须在使用时读——测试里替身的 isMobile 是固定值。 */
function detectMobile(): boolean {
  return Platform.isMobile;
}

/**
 * 页面最终旋转角度 = 文件自带的 `/Rotate` + 用户选的额外角度。
 *
 * pdf.js 的 `getViewport({ rotation })` 是**绝对**角度而不是增量：
 * 直接把用户选的 90 传进去，会把本来就横置的页面掰正（扫描件常见 `/Rotate 90`）。
 */
function rotationOf(page: { rotate?: number }, extra: number): number {
  const base = Number(page?.rotate) || 0;
  const extraSafe = Number(extra) || 0;
  const sum = (base + extraSafe) % 360;
  return sum < 0 ? sum + 360 : sum;
}
