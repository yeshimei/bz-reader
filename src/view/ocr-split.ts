/* ============================================================
 * bz-reader · OCR 文字分屏对照（view/ocr-split.ts）
 *
 * 左图右文（桌面）/ 上图下文（手机）：右侧是懒渲染的识别文字页块，
 * 左侧 PDF 滚动时按「页 + 行坐标」定位右侧，右侧滚动时反算回左侧。
 * 不自动触发识别，也不改变已有透明文字层——它只是另一条对照阅读的路。
 * ============================================================ */

import { t } from '../i18n';
import {
  anchorLineIndex,
  lineAnchorTop,
  proportionalAnchorTop,
  scrollTopForLine,
  splitLinesOf,
  type SplitLineInfo,
} from '../engine/pdf/ocr-split-sync';
import { endpointToCharOffset } from '../engine/pdf/char-offset';
import { encodePdfLocator } from '../engine/pdf/locator';
import type { OcrPage } from '../engine/pdf/ocr';
import type { SelectionInfo } from '../engine/host';

export interface OcrSplitDeps {
  /** 放分屏面板的舞台（.bzs-stage），面板会插在 .bzr-pdf 后面 */
  stage: HTMLElement;
  /** 总页数 */
  totalPages: number;
  /** 左侧视口当前锚点 */
  anchor: () => { page: number; top: number } | null;
  /** 让左侧滚到某页的页内视觉位置 */
  scrollTo: (page: number, top: number) => void;
  /** 订阅左侧滚动 */
  watchScroll: (listener: () => void) => () => void;
  /** 某页的识别结果 */
  ocrOf: (page: number) => OcrPage | null;
  /** 当前页面旋转角度（0/90/180/270） */
  rotation: () => number;
  /** 点「识别本页」；返回的 Promise 结束时清掉「识别中」占位 */
  onRecognize: (page: number) => void | Promise<void>;
  /** 点关闭 */
  onClose: () => void;
  /**
   * 选中右栏识别文字：与左侧 PDF 文字层同一条回传通道（划词工具条、
   * 想法 / 书摘 / 划线 / AI / 双链等全功能共用 2026-12-28）。
   */
  onSelect?: (info: SelectionInfo | null, opts?: { release?: boolean }) => void;
}

const RENDER_RADIUS = 1;
const GUARD_MS = 140;

function clampPage(n: number, total: number): number {
  const v = Math.floor(Number(n) || 1);
  return Math.min(Math.max(1, v), Math.max(1, total));
}

export class OcrSplitView {
  private readonly root: HTMLElement;
  private readonly scroll: HTMLElement;
  private readonly pageLabel: HTMLElement;
  private readonly sections: HTMLElement[] = [];
  private readonly rendered = new Set<number>();
  private readonly recognizing = new Set<number>();
  private readonly unwatch: () => void;
  private currentPage = 1;
  private destroyed = false;
  private raf = 0;
  private guardSide: 'left' | 'right' | null = null;
  private guardUntil = 0;
  private activeLine: HTMLElement | null = null;
  private selTimer: number | null = null;
  private ownsSelection = false;

  constructor(protected readonly deps: OcrSplitDeps) {
    this.root = createEl('aside', { cls: 'bzr-ocr-split' });

    const head = createDiv({ cls: 'bzr-ocr-split-head' });
    const title = createSpan({ cls: 'bzr-ocr-split-title', text: t('pdf.ocrSplit.title') });
    this.pageLabel = createSpan({ cls: 'bzr-ocr-split-page' });
    const close = createEl('button', { cls: 'bzr-ocr-split-close' });
    close.type = 'button';
    const closeLabel = createSpan({ cls: 'bzs-sr-only', text: t('pdf.ocrSplit.close') });
    close.textContent = '×';
    close.appendChild(closeLabel);
    head.append(title, this.pageLabel, close);

    this.scroll = createDiv({ cls: 'bzr-ocr-split-scroll' });
    const total = Math.max(1, Math.floor(deps.totalPages) || 1);
    for (let page = 1; page <= total; page += 1) {
      const sec = createEl('section', { cls: 'bzr-ocr-page is-placeholder' });
      sec.dataset.ocrPage = String(page);
      const label = createDiv({
        cls: 'bzr-ocr-page-label',
        text: t('pdf.ocrSplit.page', { n: String(page) }),
      });
      const body = createDiv({ cls: 'bzr-ocr-page-body' });
      sec.append(label, body);
      this.sections.push(sec);
      this.scroll.appendChild(sec);
    }
    this.root.append(head, this.scroll);
    deps.stage.appendChild(this.root);

    this.root.addEventListener('click', this.onClick);
    this.root.addEventListener('pointerup', this.onPointerUp);
    this.root.addEventListener('keyup', this.onKeyUp);
    this.scroll.addEventListener('scroll', this.onRightScroll, { passive: true });
    document.addEventListener('selectionchange', this.onDocumentSelectionChange);
    this.unwatch = deps.watchScroll(() => this.onLeftScroll());

    const anchor = deps.anchor();
    this.currentPage = clampPage(anchor?.page ?? 1, total);
    this.updateHead();
    this.ensureNear(this.currentPage);
    this.syncFromLeft();
  }

  /** 外壳销毁 / 关分屏时收干净监听与节点 */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.selTimer !== null) {
      window.clearTimeout(this.selTimer);
      this.selTimer = null;
    }
    if (this.ownsSelection) {
      this.ownsSelection = false;
      const sel = document.getSelection();
      if (sel && this.selectionInRoot(sel)) sel.removeAllRanges();
      this.deps.onSelect?.(null);
    }
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.unwatch?.();
    this.root.removeEventListener('click', this.onClick);
    this.root.removeEventListener('pointerup', this.onPointerUp);
    this.root.removeEventListener('keyup', this.onKeyUp);
    this.scroll.removeEventListener('scroll', this.onRightScroll);
    document.removeEventListener('selectionchange', this.onDocumentSelectionChange);
    this.root.remove();
    this.activeLine = null;
  }

  /** 某页识别完成：重画那一页，若正看着它就重新对齐一次 */
  refreshPage(page: number): void {
    if (this.destroyed) return;
    const n = clampPage(page, this.sections.length);
    this.recognizing.delete(n);
    const sec = this.sections[n - 1];
    if (!sec) return;
    const near = Math.abs(n - this.currentPage) <= RENDER_RADIUS || this.rendered.has(n);
    if (!near) return;
    this.renderPage(n, sec, true);
    if (n === this.currentPage) this.syncFromLeft(true);
  }

  /** 整本识别结果被替换（开书 / 清结果）：全部回到懒加载起点 */
  refreshAll(): void {
    if (this.destroyed) return;
    this.dropOwnedSelection();
    for (let i = 0; i < this.sections.length; i += 1) {
      const sec = this.sections[i];
      this.resetPlaceholder(sec);
    }
    this.rendered.clear();
    this.recognizing.clear();
    this.activeLine = null;
    const anchor = this.deps.anchor();
    this.currentPage = clampPage(anchor?.page ?? this.currentPage, this.sections.length);
    this.updateHead();
    this.ensureNear(this.currentPage);
    this.syncFromLeft(true);
  }

  private resetPlaceholder(sec: HTMLElement): void {
    sec.classList.add('is-placeholder');
    delete sec.dataset.rendered;
    const body = sec.querySelector('.bzr-ocr-page-body');
    body?.replaceChildren();
  }

  private updateHead(): void {
    this.pageLabel.textContent = t('pdf.ocrSplit.page', { n: String(this.currentPage) });
  }

  private ensureNear(page: number): void {
    const total = this.sections.length;
    for (let p = Math.max(1, page - RENDER_RADIUS); p <= Math.min(total, page + RENDER_RADIUS); p += 1) {
      const sec = this.sections[p - 1];
      if (!sec || this.rendered.has(p)) continue;
      this.renderPage(p, sec, false);
    }
  }

  private renderPage(page: number, sec: HTMLElement, force: boolean): void {
    const body = sec.querySelector<HTMLElement>('.bzr-ocr-page-body');
    if (!body) return;
    if (!force && this.rendered.has(page)) return;
    const ocr = this.deps.ocrOf(page);
    const live = document.getSelection();
    if (this.ownsSelection && live?.anchorNode && sec.contains(live.anchorNode)) this.dropOwnedSelection();
    this.rendered.add(page);
    sec.classList.remove('is-placeholder');
    sec.dataset.rendered = '1';
    body.replaceChildren();

    const empty = (text: string, button: boolean): void => {
      const box = createDiv({ cls: 'bzr-ocr-empty' });
      const span = createSpan({ text });
      box.appendChild(span);
      if (button) {
        const btn = createEl('button', { cls: 'bzr-ocr-rec-btn', text: t('pdf.ocrSplit.recognize') });
        btn.type = 'button';
        btn.dataset.page = String(page);
        box.appendChild(btn);
      }
      body.appendChild(box);
    };

    if (!ocr) {
      if (this.recognizing.has(page)) {
        empty(t('pdf.ocrSplit.recognizing'), false);
      } else {
        empty(t('pdf.ocrSplit.unrecognized'), true);
      }
      return;
    }

    const lines = splitLinesOf(ocr, this.deps.rotation());
    if (lines.length) {
      const frag = createFragment();
      lines.forEach((line, index) => {
        /* 2026-12-28：不用 <button>——这里是「可阅读的识别正文」，要能拖选、
           带系统选区和划词工具条；点击联动改由 onClick 里的非按钮分支处理。 */
        const lineEl = createEl('div', { cls: 'bzr-ocr-line' });
        lineEl.dataset.lineIndex = String(index);
        lineEl.textContent = line.text;
        frag.appendChild(lineEl);
      });
      body.appendChild(frag);
      return;
    }

    const text = String(ocr.text ?? '').trim();
    if (text) {
      const box = createDiv({ cls: 'bzr-ocr-text', text });
      body.appendChild(box);
      return;
    }
    empty(t('pdf.ocrSplit.empty'), false);
  }

  /* ── 左侧 → 右侧 ── */

  private onLeftScroll(): void {
    if (this.destroyed) return;
    if (this.guardSide === 'left' && performance.now() < this.guardUntil) return;
    if (this.raf) return;
    this.raf = window.requestAnimationFrame(() => {
      this.raf = 0;
      if (!this.destroyed) this.syncFromLeft();
    });
  }

  private scrollOffsetOf(node: HTMLElement): number {
    const r = node.getBoundingClientRect();
    const s = this.scroll.getBoundingClientRect();
    return r.top - s.top + this.scroll.scrollTop;
  }

  private syncFromLeft(force = false): void {
    if (this.destroyed) return;
    const anchor = this.deps.anchor();
    if (!anchor) return;
    const total = this.sections.length;
    const page = clampPage(anchor.page, total);
    this.currentPage = page;
    this.updateHead();
    this.ensureNear(page);
    const sec = this.sections[page - 1];
    if (!sec) return;
    const lines = splitLinesOf(this.deps.ocrOf(page), this.deps.rotation());
    let target: HTMLElement | null = null;
    let desired = this.scrollOffsetOf(sec);
    if (lines.length) {
      const idx = anchorLineIndex(lines, anchor.top);
      const lineEl = sec.querySelector<HTMLElement>(`.bzr-ocr-line[data-line-index="${idx}"]`);
      if (lineEl) {
        target = lineEl;
        /* 吸顶页标签会盖住视口顶部，目标行要落在标签下方而不是 12px 处 */
        const label = sec.querySelector<HTMLElement>('.bzr-ocr-page-label');
        const pad = 12 + (label?.offsetHeight ?? 0);
        const offset = this.scrollOffsetOf(lineEl);
        desired = scrollTopForLine({ offsetTop: offset, height: lineEl.offsetHeight }, 0, pad);
      }
    }
    const next = Math.max(0, Math.round(desired));
    if (force || Math.abs(this.scroll.scrollTop - next) > 1) {
      this.guardSide = 'right';
      this.guardUntil = performance.now() + GUARD_MS;
      this.scroll.scrollTop = next;
    }
    this.setActiveLine(target);
  }

  /* ── 右侧 → 左侧 ── */

  private onRightScroll = (): void => {
    if (this.destroyed) return;
    if (this.guardSide === 'right' && performance.now() < this.guardUntil) return;
    if (this.raf) return;
    this.raf = window.requestAnimationFrame(() => {
      this.raf = 0;
      if (!this.destroyed) this.syncFromRight();
    });
  };

  private sectionAt(y: number): { page: number; sec: HTMLElement } | null {
    const total = this.sections.length;
    if (!total) return null;
    let lo = 0;
    let hi = total - 1;
    let idx = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const top = this.sections[mid].offsetTop;
      if (top <= y + 1) {
        idx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    const sec = this.sections[idx];
    return sec ? { page: idx + 1, sec } : null;
  }

  private syncFromRight(): void {
    if (this.destroyed) return;
    const y = this.scroll.scrollTop + 8;
    const hit = this.sectionAt(y);
    if (!hit) return;
    const { page, sec } = hit;
    this.ensureNear(page);
    this.currentPage = page;
    this.updateHead();
    const lines = splitLinesOf(this.deps.ocrOf(page), this.deps.rotation());
    if (lines.length) {
      const lineEls = Array.from(sec.findAll('.bzr-ocr-line'));
      let chosen = lineEls.length ? lineEls[0] : null;
      for (const el of lineEls) {
        const bottom = this.scrollOffsetOf(el) + el.offsetHeight;
        if (bottom > y) {
          chosen = el;
          break;
        }
      }
      const idx = chosen ? Number(chosen.dataset.lineIndex ?? 0) : -1;
      if (idx >= 0 && idx < lines.length) {
        const top = lineAnchorTop(lines, idx);
        this.guardSide = 'left';
        this.guardUntil = performance.now() + GUARD_MS;
        this.deps.scrollTo(page, top);
        this.setActiveLine(chosen);
        return;
      }
    }
    /* 没有行坐标（未识别 / 整页文字）：按页块内滚动比例折算 */
    const secTop = sec.offsetTop;
    const secHeight = Math.max(1, sec.offsetHeight);
    const top = proportionalAnchorTop(Math.max(0, this.scroll.scrollTop - secTop), secHeight);
    this.guardSide = 'left';
    this.guardUntil = performance.now() + GUARD_MS;
    this.deps.scrollTo(page, top);
    this.setActiveLine(null);
  }

  private setActiveLine(node: HTMLElement | null): void {
    if (this.activeLine === node) return;
    this.activeLine?.classList.remove('is-active');
    this.activeLine = node;
    this.activeLine?.classList.add('is-active');
  }

  /* ── 划词：右栏识别文字 → 壳层文字工具条（与 PDF 文字层同一条路） ── */

  /** 当前浏览器选区是否落在右栏识别正文里（壳层用来区分 PDF 文字层 / 分屏） */
  isSelectionInside(sel: Selection | null = document.getSelection()): boolean {
    return !!sel && !sel.isCollapsed && this.selectionInRoot(sel);
  }

  private nodeInRoot(node: Node | null): boolean {
    if (!node) return false;
    const el = node.nodeType === 1 ? (node as Element) : node.parentElement;
    return !!el && this.scroll.contains(el);
  }

  private selectionInRoot(sel: Selection): boolean {
    return this.nodeInRoot(sel.anchorNode) && this.nodeInRoot(sel.focusNode);
  }

  private pageSectionOf(node: Node | null): HTMLElement | null {
    if (!node) return null;
    const el = node.nodeType === 1 ? (node as Element) : node.parentElement;
    const sec = (el?.closest?.('.bzr-ocr-page') as HTMLElement | null) ?? null;
    return sec && this.scroll.contains(sec) ? sec : null;
  }

  private dropOwnedSelection(): void {
    if (!this.ownsSelection) return;
    this.ownsSelection = false;
    if (this.selTimer !== null) {
      window.clearTimeout(this.selTimer);
      this.selTimer = null;
    }
    this.deps.onSelect?.(null);
  }

  /**
   * 上报右栏选区。与左侧 PDF 文字层不同：这里没有 pdf.js 的 `.textLayer`，
   * 但每页正文的字符顺序与透明文字层严格一致（同样是 orderOcrLines 的行），
   * 所以用同一个 endpointToCharOffset 折算成 `pdf/<页>/<起>-<止>`，
   * 落线后左侧页面上的高亮、反链与定位照常可用。
   */
  private emitSelection(release = false): void {
    if (this.destroyed) return;
    const sel = document.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed || !this.selectionInRoot(sel)) {
      this.dropOwnedSelection();
      return;
    }
    const range = sel.getRangeAt(0);
    const sec = this.pageSectionOf(range.startContainer);
    if (!sec || sec !== this.pageSectionOf(range.endContainer)) {
      this.dropOwnedSelection();
      return;
    }
    const page = clampPage(Number(sec.dataset.ocrPage || this.currentPage), this.sections.length);
    const body = sec.querySelector<HTMLElement>('.bzr-ocr-page-body');
    const loc = body ? splitSelectionLocator(body, range, page) : null;
    const bounds = rectOfRange(range);
    if (!loc || !bounds) {
      this.dropOwnedSelection();
      return;
    }
    this.ownsSelection = true;
    this.deps.onSelect?.(
      {
        text: loc.text,
        cfiRange: loc.cfiRange,
        chapterIndex: page - 1,
        anchor: bounds,
        bounds,
      },
      { release },
    );
  }

  private onDocumentSelectionChange = (): void => {
    if (this.destroyed) return;
    if (this.selTimer !== null) window.clearTimeout(this.selTimer);
    this.selTimer = window.setTimeout(() => {
      this.selTimer = null;
      if (!this.destroyed) this.emitSelection(false);
    }, 160);
  };

  private onPointerUp = (): void => {
    /* 与 PDF 引擎同款：松手这一刻再补报一次 release（选中自动划线据此落线）。
       移动端不用 release 逻辑，由壳层 auto-mark 自己判平台。 */
    window.setTimeout(() => {
      if (!this.destroyed) this.emitSelection(true);
    }, 30);
  };

  private onKeyUp = (): void => {
    window.setTimeout(() => {
      if (!this.destroyed) this.emitSelection(true);
    }, 30);
  };

  private hasLiveSelection(): boolean {
    const sel = document.getSelection();
    return !!sel && !sel.isCollapsed && this.selectionInRoot(sel);
  }

  private onClick = (ev: MouseEvent): void => {
    const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>('button');
    if (target) {
      if (target.classList.contains('bzr-ocr-split-close')) {
        ev.preventDefault();
        this.deps.onClose();
        return;
      }
      if (target.classList.contains('bzr-ocr-rec-btn')) {
        ev.preventDefault();
        const page = clampPage(Number(target.dataset.page || this.currentPage), this.sections.length);
        this.recognizing.add(page);
        this.renderPage(page, this.sections[page - 1], true);
        Promise.resolve(this.deps.onRecognize(page))
          .catch(() => undefined)
          .finally(() => {
            if (this.destroyed) return;
            if (this.recognizing.delete(page)) this.refreshPage(page);
          });
      }
      return;
    }
    const line = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.bzr-ocr-line');
    if (!line || !this.scroll.contains(line)) return;
    /* 正在拖选文字时不当作「点击联动左侧」，否则选完一段会顺带跳滚动位 */
    if (this.hasLiveSelection()) return;
    ev.preventDefault();
    const sec = line.closest<HTMLElement>('.bzr-ocr-page');
    const page = clampPage(Number(sec?.dataset.ocrPage || this.currentPage), this.sections.length);
    const idx = Number(line.dataset.lineIndex ?? -1);
    const lines = splitLinesOf(this.deps.ocrOf(page), this.deps.rotation());
    if (!lines.length || idx < 0 || idx >= lines.length) return;
    const top = lineAnchorTop(lines, idx);
    this.guardSide = 'left';
    this.guardUntil = performance.now() + GUARD_MS;
    this.deps.scrollTo(page, top);
    this.currentPage = page;
    this.updateHead();
    this.setActiveLine(line);
  };
}

/**
 * 把右栏正文里的 DOM 选区折算成与 PDF 透明文字层一致的定位串。
 *
 * 正文容器里只有「每行一个块」或「整页一段」两种结构，文字节点按文档序
 * 拼接后与 PDF 文字层（同样由 orderOcrLines 逐行 span 拼成）的字符偏移
 * 完全对齐；因此划词后存下来的 `pdf/<页>/<起>-<止>` 能在左侧渲染高亮、
 * 支持反链与再次点开。
 */
export function splitSelectionLocator(
  body: HTMLElement,
  range: Range,
  page: number,
): { text: string; cfiRange: string; start: number; end: number } | null {
  const start = endpointToCharOffset(body, range.startContainer, range.startOffset);
  const end = endpointToCharOffset(body, range.endContainer, range.endOffset);
  if (start === null || end === null || end <= start) return null;
  let out = '';
  let acc = 0;
  for (const child of Array.from(body.childNodes)) {
    const raw = child.textContent ?? '';
    const len = raw.length;
    const a = Math.max(start, acc);
    const b = Math.min(end, acc + len);
    if (b > a) {
      if (out) out += '\n';
      out += raw.slice(a - acc, b - acc);
    }
    acc += len;
  }
  if (!out) out = (body.textContent ?? '').slice(start, end);
  if (!out.trim()) return null;
  return { text: out, cfiRange: encodePdfLocator(page, start, end), start, end };
}

/** 选区外接矩形（视口坐标）；整段量不到就退回第一块 client rect */
function rectOfRange(range: Range): { left: number; top: number; width: number; height: number } | null {
  const b = range.getBoundingClientRect?.();
  if (b && (b.width > 0 || b.height > 0)) {
    return { left: b.left, top: b.top, width: b.width, height: b.height };
  }
  const list = typeof range.getClientRects === 'function' ? Array.from(range.getClientRects()) : [];
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const r of list) {
    if (!r || (r.width === 0 && r.height === 0)) continue;
    left = Math.min(left, r.left);
    top = Math.min(top, r.top);
    right = Math.max(right, r.right);
    bottom = Math.max(bottom, r.bottom);
  }
  if (!Number.isFinite(left)) return null;
  return { left, top, width: right - left, height: bottom - top };
}

/** 给单测 / 调用方取某页行信息（不必实例化 DOM） */
export function splitPageLines(ocr: OcrPage | null, rotation: number): SplitLineInfo[] {
  return splitLinesOf(ocr, rotation);
}