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
import type { OcrPage } from '../engine/pdf/ocr';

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

  constructor(protected readonly deps: OcrSplitDeps) {
    const doc = deps.stage.ownerDocument || document;
    this.root = doc.createElement('aside');
    this.root.className = 'bzr-ocr-split';

    const head = doc.createElement('div');
    head.className = 'bzr-ocr-split-head';
    const title = doc.createElement('span');
    title.className = 'bzr-ocr-split-title';
    title.textContent = t('pdf.ocrSplit.title');
    this.pageLabel = doc.createElement('span');
    this.pageLabel.className = 'bzr-ocr-split-page';
    const close = doc.createElement('button');
    close.type = 'button';
    close.className = 'bzr-ocr-split-close';
    const closeLabel = doc.createElement('span');
    closeLabel.className = 'bzs-sr-only';
    closeLabel.textContent = t('pdf.ocrSplit.close');
    close.textContent = '×';
    close.appendChild(closeLabel);
    head.append(title, this.pageLabel, close);

    this.scroll = doc.createElement('div');
    this.scroll.className = 'bzr-ocr-split-scroll';
    const total = Math.max(1, Math.floor(deps.totalPages) || 1);
    for (let page = 1; page <= total; page += 1) {
      const sec = doc.createElement('section');
      sec.className = 'bzr-ocr-page is-placeholder';
      sec.dataset.ocrPage = String(page);
      const label = doc.createElement('div');
      label.className = 'bzr-ocr-page-label';
      label.textContent = t('pdf.ocrSplit.page', { n: String(page) });
      const body = doc.createElement('div');
      body.className = 'bzr-ocr-page-body';
      sec.append(label, body);
      this.sections.push(sec);
      this.scroll.appendChild(sec);
    }
    this.root.append(head, this.scroll);
    deps.stage.appendChild(this.root);

    this.root.addEventListener('click', this.onClick);
    this.scroll.addEventListener('scroll', this.onRightScroll, { passive: true });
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
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.unwatch?.();
    this.root.removeEventListener('click', this.onClick);
    this.scroll.removeEventListener('scroll', this.onRightScroll);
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
    const doc = sec.ownerDocument;
    this.rendered.add(page);
    sec.classList.remove('is-placeholder');
    sec.dataset.rendered = '1';
    body.replaceChildren();

    const empty = (text: string, button: boolean): void => {
      const box = doc.createElement('div');
      box.className = 'bzr-ocr-empty';
      const span = doc.createElement('span');
      span.textContent = text;
      box.appendChild(span);
      if (button) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'bzr-ocr-rec-btn';
        btn.dataset.page = String(page);
        btn.textContent = t('pdf.ocrSplit.recognize');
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
      const frag = doc.createDocumentFragment();
      lines.forEach((line, index) => {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.className = 'bzr-ocr-line';
        btn.dataset.lineIndex = String(index);
        btn.textContent = line.text;
        frag.appendChild(btn);
      });
      body.appendChild(frag);
      return;
    }

    const text = String(ocr.text ?? '').trim();
    if (text) {
      const box = doc.createElement('div');
      box.className = 'bzr-ocr-text';
      box.textContent = text;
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
    this.raf = requestAnimationFrame(() => {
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
    this.raf = requestAnimationFrame(() => {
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
      const lineEls = Array.from(sec.querySelectorAll<HTMLElement>('.bzr-ocr-line'));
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

  private onClick = (ev: MouseEvent): void => {
    const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>('button');
    if (!target) return;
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
      return;
    }
    if (target.classList.contains('bzr-ocr-line')) {
      ev.preventDefault();
      const sec = target.closest<HTMLElement>('.bzr-ocr-page');
      const page = clampPage(Number(sec?.dataset.ocrPage || this.currentPage), this.sections.length);
      const idx = Number(target.dataset.lineIndex ?? -1);
      const lines = splitLinesOf(this.deps.ocrOf(page), this.deps.rotation());
      if (!lines.length || idx < 0 || idx >= lines.length) return;
      const top = lineAnchorTop(lines, idx);
      this.guardSide = 'left';
      this.guardUntil = performance.now() + GUARD_MS;
      this.deps.scrollTo(page, top);
      this.currentPage = page;
      this.updateHead();
      this.setActiveLine(target);
    }
  };
}

/** 给单测 / 调用方取某页行信息（不必实例化 DOM） */
export function splitPageLines(ocr: OcrPage | null, rotation: number): SplitLineInfo[] {
  return splitLinesOf(ocr, rotation);
}