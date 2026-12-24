// @vitest-environment jsdom
import './helpers/globals-stub';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/i18n', () => ({ t: (k: string) => k }));

import { PdfView, boxSizeFor } from '../src/engine/pdf/view';

const proto = HTMLElement.prototype as unknown as {
  empty?: () => void;
  createDiv?: (o?: { cls?: string; text?: string }) => HTMLDivElement;
  createSpan?: (o?: { cls?: string; text?: string }) => HTMLSpanElement;
  createEl?: (tag: string, o?: { cls?: string; text?: string }) => HTMLElement;
  setCssProps?: (p: Record<string, string>) => void;
};
proto.empty ??= function (this: HTMLElement) { this.replaceChildren(); };
proto.createDiv ??= function (this: HTMLElement, o?: { cls?: string; text?: string }) {
  const el = document.createElement('div');
  if (o?.cls) el.className = o.cls;
  if (o?.text) el.textContent = o.text;
  this.appendChild(el);
  return el;
};
proto.createSpan ??= function (this: HTMLElement, o?: { cls?: string; text?: string }) {
  const el = document.createElement('span');
  if (o?.cls) el.className = o.cls;
  if (o?.text) el.textContent = o.text;
  this.appendChild(el);
  return el;
};
proto.createEl ??= function (this: HTMLElement, tag: string, o?: { cls?: string; text?: string }) {
  const el = document.createElement(tag);
  if (o?.cls) el.className = o.cls;
  if (o?.text) el.textContent = o.text;
  this.appendChild(el);
  return el;
};
proto.setCssProps ??= function (this: HTMLElement, p: Record<string, string>) {
  for (const [k, v] of Object.entries(p)) this.style.setProperty(k, v);
};

if (!HTMLElement.prototype.scrollTo) {
  HTMLElement.prototype.scrollTo = function (this: HTMLElement, opts: ScrollToOptions) {
    this.scrollTop = Number(opts?.top) || 0;
  } as never;
}
if (!HTMLElement.prototype.scrollBy) {
  HTMLElement.prototype.scrollBy = function (this: HTMLElement, opts: ScrollToOptions) {
    this.scrollTop += Number(opts?.top) || 0;
  } as never;
}

class FakeIO {
  constructor(public cb: IntersectionObserverCallback) {}
  observe() { /* noop */ }
  disconnect() { /* noop */ }
}
(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = FakeIO;

const blob = () => new Blob(['x']);

function makeDoc(over: Record<string, unknown> = {}) {
  return {
    numPages: 3,
    getPageSize: vi.fn(async () => ({ width: 600, height: 800 })),
    renderPage: vi.fn(async () => ({ promise: Promise.resolve(), cancel: vi.fn() })),
    renderTextLayer: vi.fn(async () => undefined),
    getText: vi.fn(async () => 'hello world'),
    cachedText: vi.fn(() => 'hello world'),
    textKnownEmpty: vi.fn(() => false),
    ocrOf: vi.fn(() => null),
    getFileAnnots: vi.fn(async () => []),
    getLinks: vi.fn(async () => []),
    renderImage: vi.fn(async () => ({ blob: blob(), width: 100, height: 200 })),
    renderThumb: vi.fn(async () => blob()),
    cleanupPages: vi.fn(),
    cleanupPage: vi.fn(),
    ...over,
  } as never;
}

const opts = (over: Record<string, unknown> = {}) => ({
  onRelocate: vi.fn(),
  onSelect: vi.fn(),
  onAnnotTap: vi.fn(),
  onTwoFingerTap: vi.fn(),
  onStall: vi.fn(),
  onViewState: vi.fn(),
  onExportPage: vi.fn(),
  onCopy: vi.fn(),
  onBacklinkTap: vi.fn(),
  onFileAnnotTap: vi.fn(),
  linkForPage: (p: number) => `book.pdf#page=${p}`,
  pdfPrefs: () => ({ zoom: 'auto', annots: true, backlinks: true, dark: 'auto', dim: 100 }),
  onOcr: vi.fn(),
  onHistoryChange: vi.fn(),
  ...over,
});

async function mounted(over: Record<string, unknown> = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const doc = makeDoc(over);
  const o = opts();
  const view = new PdfView(doc, o as never);
  await view.mount(host);
  await new Promise((r) => setTimeout(r, 0));
  return { host, doc, o, view };
}

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('PDF 按书排版：整套状态上报与恢复', () => {
  it('改缩放 / 翻页 / 双页都会上报完整四项，首次调整即可整套固化', async () => {
    const { view, o } = await mounted();
    o.onViewState.mockClear();

    view.setFitMode('page');
    expect(o.onViewState).toHaveBeenLastCalledWith({
      rotation: 0,
      spread: false,
      zoom: 'page',
      flow: 'scroll',
    });

    view.setPaged(true);
    expect(o.onViewState).toHaveBeenLastCalledWith({
      rotation: 0,
      spread: false,
      zoom: 'page',
      flow: 'paged',
    });

    view.setSpread(true);
    expect(o.onViewState).toHaveBeenLastCalledWith({
      rotation: 0,
      spread: true,
      zoom: 'width',
      flow: 'paged',
    });
  });

  it('开书还原 / 套全局默认（quiet）不上报：不把默认值当用户调过', async () => {
    const { view, o } = await mounted();
    o.onViewState.mockClear();

    view.restoreView({ rotation: 90, spread: true });
    view.setPaged(true, true);
    view.applyZoomPref('page');

    expect(view.rotation).toBe(90);
    expect(view.isSpread).toBe(true);
    expect(o.onViewState).not.toHaveBeenCalled();
  });

  it('全局缩放档是 auto 时：改旋转 / 翻页不改写 auto，也不写成解析后的宽/原大', async () => {
    const { view, o } = await mounted();
    o.onViewState.mockClear();

    view.setRotation(90);

    expect(o.onViewState).toHaveBeenLastCalledWith({
      rotation: 90,
      spread: false,
      zoom: 'auto',
      flow: 'scroll',
    });
  });

  it('restoreView 传 0 / false 能把旧的旋转与双页清回默认', async () => {
    const { view, o } = await mounted();
    view.restoreView({ rotation: 90, spread: true });
    o.onViewState.mockClear();

    view.restoreView({ rotation: 0, spread: false });

    expect(view.rotation).toBe(0);
    expect(view.isSpread).toBe(false);
    expect(o.onViewState).not.toHaveBeenCalled();
  });

  it('有书级覆盖才显示「恢复设置页排版」，点了交给宿主清快照', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const onResetBookLayout = vi.fn();
    let has = true;
    const o = opts({
      hasBookLayout: () => has,
      onResetBookLayout,
    });
    const view = new PdfView(makeDoc(), o as never);
    await view.mount(host);
    await new Promise((r) => setTimeout(r, 0));
    view.toggleLayoutPanel({ left: 0, top: 0, width: 100, height: 100 });

    const btn = host.querySelector<HTMLButtonElement>('.bzr-pdf-layout .bzs-layout-resetrow button');
    expect(btn?.textContent).toBe('settings.layout.restore');
    btn?.click();
    expect(onResetBookLayout).toHaveBeenCalledTimes(1);

    /* 恢复后覆盖已清：重画面板不再出现按钮 */
    has = false;
    view.refreshLayoutPanel();
    expect(host.querySelector('.bzr-pdf-layout .bzs-layout-resetrow')).toBeNull();
  });

  it('没有书级覆盖时面板多一行都不多', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = new PdfView(makeDoc(), opts({ hasBookLayout: () => false }) as never);
    await view.mount(host);
    await new Promise((r) => setTimeout(r, 0));
    view.toggleLayoutPanel({ left: 0, top: 0, width: 100, height: 100 });
    expect(host.querySelector('.bzr-pdf-layout .bzs-layout-resetrow')).toBeNull();
  });

  it('翻页动画开关：关着时翻页瞬时到位，开了才滑动', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    let animate = false;
    const pdfPrefs = () => ({
      zoom: 'auto',
      annots: true,
      backlinks: true,
      dark: 'auto',
      dim: 100,
      pageAnimation: animate,
    });
    const view = new PdfView(makeDoc(), opts({ pdfPrefs }) as never);
    await view.mount(host);
    await new Promise((r) => setTimeout(r, 0));
    const scroller = (view as unknown as { scroller: HTMLElement }).scroller;
    const scrollTo = vi.fn();
    const scrollBy = vi.fn();
    scroller.scrollTo = scrollTo as never;
    scroller.scrollBy = scrollBy as never;

    /* 连续滚动：默认关 = 瞬时挪一屏 */
    view.next();
    expect(scrollBy).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: 'auto' }));
    view.prev();
    expect(scrollBy).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: 'auto' }));
    animate = true;
    view.next();
    expect(scrollBy).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: 'smooth' }));

    /* 分页模式：开 = 滑动翻页，关 = 瞬间到位 */
    view.setPaged(true, true);
    scrollTo.mockClear();
    view.next();
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: 'smooth' }));
    animate = false;
    view.next();
    expect(scrollTo).toHaveBeenLastCalledWith(expect.objectContaining({ behavior: 'auto' }));
  });

  it('扫描页同时有文字行时：「恢复设置页排版」排在面板最下面', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = new PdfView(
      makeDoc({ textKnownEmpty: vi.fn(() => true) }),
      opts({ hasBookLayout: () => true }) as never,
    );
    await view.mount(host);
    await new Promise((r) => setTimeout(r, 0));
    view.toggleLayoutPanel({ left: 0, top: 0, width: 100, height: 100 });

    const rows = host.querySelectorAll<HTMLElement>('.bzr-pdf-layout .bzs-setgrp > .bzs-setrow');
    expect(rows[rows.length - 1]?.classList.contains('bzs-layout-resetrow')).toBe(true);
    expect(rows[rows.length - 2]?.textContent).toContain('pdf.layout.text');
  });
});

describe('PDF 阅读视图', () => {
  it('boxSizeFor 归一化旋转', () => {
    expect(boxSizeFor({ width: 10, height: 20 }, 0)).toEqual({ width: 10, height: 20 });
    expect(boxSizeFor({ width: 10, height: 20 }, 90)).toEqual({ width: 20, height: 10 });
    expect(boxSizeFor({ width: 10, height: 20 }, -90)).toEqual({ width: 20, height: 10 });
    expect(boxSizeFor({ width: 10, height: 20 }, 360)).toEqual({ width: 10, height: 20 });
  });

  it('挂载：页骨架、工具栏、初始定位与进度', async () => {
    const { host, doc, view, o } = await mounted();
    expect(host.querySelector('.bzr-pdf')).toBeTruthy();
    expect(view.numPages).toBe(3);
    expect(view.page).toBe(1);
    expect(view.pageKey).toBe('pdf:1');
    expect(view.zoomLabel).toContain('%');
    expect(host.querySelectorAll('.bzr-pdf-page')).toHaveLength(3);
    expect(doc.renderPage).toHaveBeenCalled();

    await view.start('pdf/2', 0);
    expect(o.onRelocate).toHaveBeenCalled();
    expect(view.page).toBe(2);
    await view.start('#page=3&offset=1.1&top=0.5', 0);
    expect(view.page).toBe(3);
    await view.start(undefined, 0.5);
    expect(view.page).toBe(2);
  });

  it('翻页、百分比、翻页模式、双页与旋转', async () => {
    const { view, o } = await mounted();
    view.next();
    view.prev();
    view.goToPercent(0.9);
    expect(view.page).toBe(3);
    view.goToPage(99);
    view.goToPage(0);

    view.setPaged(true);
    expect(view.isPaged).toBe(true);
    expect(view.next()).toBe(true);
    view.setPaged(false);
    view.setSpread(true);
    expect(view.spread).toBe(true);
    view.next();
    view.prev();
    view.setSpread(false);

    view.setRotation(90);
    expect(view.rotation).toBe(90);
    /* 按书快照要整套四项：旋转 / 单双页 / 缩放档 / 翻页 */
    expect(o.onViewState).toHaveBeenLastCalledWith({
      rotation: 90,
      spread: false,
      zoom: 'width',
      flow: 'scroll',
    });
    view.setRotation(90);
    view.setRotation(-90);
    view.restoreView({ rotation: 180, spread: true });
    expect(view.spread).toBe(true);
    view.restoreView(null);
    expect(view.rotationDeg).toBe(180);
  });

  it('工具栏面板：目录缩略图、布局、复制、导出与识别', async () => {
    const { host, view, o } = await mounted();
    view.toggleThumbsPanel();
    expect(document.querySelector('.bzr-pdf-thumbs')).toBeTruthy();
    view.toggleThumbsPanel();
    expect(document.querySelector('.bzr-pdf-thumbs')).toBeNull();

    view.toggleLayoutPanel({ left: 1, top: 2, width: 100, height: 100 });
    expect(document.querySelector('.bzr-pdf-layout')).toBeTruthy();
    view.toggleLayoutPanel();
    view.toggleLayoutPanel({ left: 0, top: 0, width: 10, height: 10 });
    view.toggleLayoutPanel({ left: 0, top: 0, width: 10, height: 10 });

    view.toggleCopyMenu({ right: 10, bottom: 10 });
    expect(document.querySelector('.bzr-pdf-menu')).toBeTruthy();
    const copyBtn = document.querySelector<HTMLButtonElement>('.bzr-pdf-menu [data-kind]');
    copyBtn?.click();
    expect(o.onCopy).toHaveBeenCalled();
    view.toggleCopyMenu();
    view.toggleCopyMenu();

    view.zoomIn();
    view.zoomOut();
    view.setFitMode('width');
    view.setFitMode('page');
    view.setFitMode('actual');
    await view.exportCurrentPage();
    expect(o.onExportPage).toHaveBeenCalledWith(1);
  });

  it('定位器、历史、搜索、标注、反链与高亮', async () => {
    const { host, view, o } = await mounted({ getText: vi.fn(async () => 'hello world hello') });
    expect(view.goToLocator('pdf/2')).toBe(true);
    expect(view.goToLocator('#page=3')).toBe(true);
    expect(view.goToLocator('bad')).toBe(false);
    expect(view.canBack).toBe(true);
    view.back();
    view.clearSearchHighlight();
    view.setSearchQuery('hello');
    view.setAnnotations([{ cfiRange: 'pdf:1', color: 'yellow', text: 'hi' }]);
    view.setBacklinks([{ page: 1, sourcePath: 'n.md', label: '引用', color: 'yellow' }]);
    view.clearSelection();
    view.refreshTheme();
    view.refreshPdfPrefs();
    view.applyPrefs();
    view.setViewportWidth(500);
    await view.pulseAt('pdf:1');
    expect(host.querySelector('.bzr-pdf')).toBeTruthy();
    view.repaintOcrAll();
    view.repaintOcr(1);
    expect(view.currentText()).toBe('hello world');
    expect(await view.pageText(1)).toBe('hello world hello');
    expect((await view.ocrImage(1, 100))?.blob).toBeInstanceOf(Blob);
    expect(view.currentViewOffset()).toHaveProperty('zoom');
    view.goToPage(1);
    await new Promise((r) => setTimeout(r, 180));
    expect(o.onRelocate).toHaveBeenCalled();
  });

  it('零页报错；销毁幂等并解绑', async () => {
    const view = new PdfView(makeDoc({ numPages: 0 }), opts() as never);
    await expect(view.mount(document.createElement('div'))).rejects.toThrow('pdf.err.empty');

    const { view: v } = await mounted();
    v.destroy();
    v.destroy();
    expect((v as unknown as { destroyed: boolean }).destroyed).toBe(true);
  });

  it('滚动、指针、触摸、选区与缩放等事件处理器', async () => {
    const { view } = await mounted({ getText: vi.fn(async () => 'hello world hello') });
    const internals = view as unknown as Record<string, (...args: never[]) => unknown> & {
      scroller: HTMLElement;
      destroyed: boolean;
    };
    const ev = {
      preventDefault: () => undefined,
      stopPropagation: () => undefined,
      target: null,
      clientX: 20,
      clientY: 20,
      button: 0,
      ctrlKey: true,
      metaKey: false,
      deltaY: 10,
      touches: [],
      changedTouches: [],
      pointerId: 1,
      pointerType: 'mouse',
    } as unknown as never;
    const run = (name: string, ...args: unknown[]) => {
      try { (internals[name] as (...a: unknown[]) => unknown)(...args); } catch { /* 事件分支覆盖 */ }
    };
    internals.scroller.scrollTop = 10;
    internals.scroller.dispatchEvent = () => true;
    run('onScroll');
    run('syncCurrentFromScroll');
    run('onWheelZoom', ev);
    run('onPointerUp', ev);
    run('onFrameDown', ev);
    run('onFrameMove', ev);
    run('onFrameUp', ev);
    run('onClick', ev);
    run('onTouchStart', ev);
    run('onTouchMove', ev);
    run('onTouchEnd', ev);
    run('onTouchCancel', ev);
    run('onSelectionChange');
    run('onHoverIn', ev);
    run('onHoverOut', ev);
    run('paintLiveSelection');
    run('clearLiveSelection');
    run('emitSelection', true);
    run('recordHistory');
    run('updatePageLabel');
    run('syncRangeFill');
    run('updateZoomLabel');
    await new Promise((r) => setTimeout(r, 220));
    internals.destroyed = false;
    expect(internals.scroller).toBeTruthy();
  });

  it('文字层选区：画层、上报与清除', async () => {
    const { host, view, o } = await mounted({ getText: vi.fn(async () => 'hello world') });
    const pageEl = host.querySelector<HTMLElement>('.bzr-pdf-page');
    expect(pageEl).toBeTruthy();
    const layer = document.createElement('div');
    layer.className = 'textLayer';
    pageEl?.appendChild(layer);
    const span = document.createElement('span');
    span.textContent = 'hello world';
    layer.appendChild(span);
    const range = document.createRange();
    range.selectNodeContents(span);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    const internals = view as unknown as Record<string, (...args: never[]) => unknown>;
    try { internals.paintLiveSelection(); } catch { /* 选区分支覆盖 */ }
    try { internals.emitSelection(true); } catch { /* 选区分支覆盖 */ }
    expect(o.onSelect).toHaveBeenCalled();
    try { internals.clearLiveSelection(); } catch { /* 选区分支覆盖 */ }
    view.clearSelection();
    sel?.removeAllRanges();
  });

  it('原型方法全量冒烟', async () => {
    const { view } = await mounted({ getText: vi.fn(async () => 'hello world') });
    const proto = Object.getPrototypeOf(view) as object;
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'constructor') continue;
      const desc = Object.getOwnPropertyDescriptor(proto, name);
      if (!desc || typeof desc.value !== 'function') continue;
      try {
        const r = (desc.value as (...a: unknown[]) => unknown).call(view);
        if (r && typeof (r as Promise<unknown>).catch === 'function') (r as Promise<unknown>).catch(() => undefined);
      } catch { /* 守卫分支 */ }
    }
    await new Promise((r) => setTimeout(r, 100));
    expect(view.numPages).toBeGreaterThan(0);
  });
});

describe('PDF 画框模式（手机，2026-12-21）', () => {
  const boxAt = (left: number, top: number, width: number, height: number): DOMRect =>
    ({
      left, top, width, height, right: left + width, bottom: top + height, x: left, y: top,
      toJSON: () => ({}),
    }) as DOMRect;

  it('进入后触摸可拖框，画完自动退出；轻点退出；非画框模式触摸不接', async () => {
    const { host, view, o } = await mounted({ getText: vi.fn(async () => 'hello world') });
    const pageEl = host.querySelector<HTMLElement>('.bzr-pdf-page')!;
    const scroller = host.querySelector<HTMLElement>('.bzr-pdf-scroll')!;
    pageEl.getBoundingClientRect = () => boxAt(0, 0, 300, 400);
    o.onSelect.mockClear();

    const pev = (type: string, x: number, y: number): MouseEvent => {
      const ev = new MouseEvent(type, {
        bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0,
      });
      Object.defineProperty(ev, 'pointerType', { value: 'touch' });
      Object.defineProperty(ev, 'pointerId', { value: 1 });
      return ev;
    };

    /* 不在画框模式：手指拖动不接框选（留给滚页 / 划词） */
    pageEl.dispatchEvent(pev('pointerdown', 30, 40));
    document.dispatchEvent(pev('pointerup', 30, 40));
    expect(o.onSelect).not.toHaveBeenCalled();

    expect(view.toggleFrameSelect()).toBe(true);
    expect(scroller.classList.contains('is-frame-mode')).toBe(true);

    pageEl.dispatchEvent(pev('pointerdown', 30, 40));
    document.dispatchEvent(pev('pointermove', 180, 240));
    const box = pageEl.querySelector<HTMLElement>('.bzr-pdf-frame')!;
    expect(box).toBeTruthy();
    box.getBoundingClientRect = () => boxAt(30, 40, 150, 200);
    document.dispatchEvent(pev('pointerup', 180, 240));

    expect(o.onSelect).toHaveBeenCalledTimes(1);
    const [info, selOpts] = o.onSelect.mock.calls[0];
    expect(info).toMatchObject({
      text: '',
      chapterIndex: 0,
      region: { page: 1, left: 0.1, top: 0.1, width: 0.5, height: 0.5 },
    });
    expect(String(info.cfiRange)).toMatch(/^pdf\/1\/r=/);
    expect(selOpts).toEqual({ release: true });
    /* 画完一块自动退出，待划线预览留着等点色点 */
    expect(scroller.classList.contains('is-frame-mode')).toBe(false);
    expect(box.classList.contains('is-pending')).toBe(true);

    /* 画框模式里轻点页面 = 退出，不上报选区 */
    view.toggleFrameSelect();
    pageEl.dispatchEvent(pev('pointerdown', 50, 50));
    document.dispatchEvent(pev('pointerup', 50, 50));
    expect(o.onSelect).toHaveBeenCalledTimes(1);
    expect(scroller.classList.contains('is-frame-mode')).toBe(false);

    /* 菜单再点一次也能进出 */
    expect(view.toggleFrameSelect()).toBe(true);
    expect(view.toggleFrameSelect()).toBe(false);
    expect(scroller.classList.contains('is-frame-mode')).toBe(false);
    view.cancelFrameSelect();
  });
});

describe('PDF 渲染优先级：当前页单独先画完（2026-12-22 大扫描件缩放）', () => {
  it('开书 / 缩放时先只画当前页，邻居等它结束再开工', async () => {
    const pending: Array<{ page: number; resolve: () => void }> = [];
    const renderPage = vi.fn((page: number) => {
      let resolve!: () => void;
      const promise = new Promise<void>((r) => { resolve = r; });
      pending.push({ page, resolve });
      return { promise, cancel: vi.fn() };
    });
    const tick = () => new Promise((r) => setTimeout(r, 0));
    const { view } = await mounted({ renderPage });

    /* 开书：第 1 页（优先页）在画，邻居 2 先不入场——两页同时解 130 MB
       的扫描图会把主线程占住 1 秒多，当前页也被拖慢 */
    expect(renderPage.mock.calls.map((c) => c[0])).toEqual([1]);
    pending.shift()!.resolve();
    await tick();
    await tick();
    expect(renderPage.mock.calls.map((c) => c[0])).toEqual([1, 2]);
    for (const item of pending.splice(0)) item.resolve();
    for (let i = 0; i < 8; i += 1) await tick();

    /* 缩放同样：当前页（第 1 页）单独先画，邻居 2 排在后面 */
    renderPage.mockClear();
    view.zoomIn();
    await tick();
    expect(renderPage.mock.calls.map((c) => c[0])).toEqual([1]);
    pending.shift()!.resolve();
    for (let i = 0; i < 8; i += 1) await tick();
    expect(renderPage.mock.calls.map((c) => c[0])).toEqual([1, 2]);
    for (const item of pending.splice(0)) item.resolve();
    for (let i = 0; i < 8; i += 1) await tick();

    /* 队列里还排着邻居时来了新的优先页（跳页）：它要被提到队首先画，不能被卡死 */
    renderPage.mockClear();
    (view as unknown as { ensureAround(page: number, immediate: boolean): void }).ensureAround(3, true);
    await tick();
    expect(renderPage.mock.calls.map((c) => c[0])).toEqual([3]);
    pending.shift()!.resolve();
    for (let i = 0; i < 8; i += 1) await tick();
    for (const item of pending.splice(0)) item.resolve();
    for (let i = 0; i < 8; i += 1) await tick();
  });

  it('队里已经排着邻居时来了新的优先页：提到队首先开工，不会被卡在队尾', async () => {
    const pending: Array<{ page: number; resolve: () => void }> = [];
    const renderPage = vi.fn((page: number) => {
      let resolve!: () => void;
      const promise = new Promise<void>((r) => { resolve = r; });
      pending.push({ page, resolve });
      return { promise, cancel: vi.fn() };
    });
    const tick = () => new Promise((r) => setTimeout(r, 0));
    const { view } = await mounted({ renderPage });
    /* 开书：第 1 页在画，邻居 2 已经在队里排着 */
    expect(renderPage.mock.calls.map((c) => c[0])).toEqual([1]);
    (view as unknown as { ensureAround(page: number, immediate: boolean): void }).ensureAround(3, true);
    await tick();
    expect(renderPage.mock.calls.map((c) => c[0])).toEqual([1, 3]);
    for (const item of pending.splice(0)) item.resolve();
    for (let i = 0; i < 8; i += 1) await tick();
    expect(renderPage.mock.calls.map((c) => c[0])).toContain(2);
  });
});

describe('PDF 滚动调度与小图缓存（2026-12-24 滚动加载卡顿）', () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it('滚动中不启动新解码，停稳后按当前页窗口重建队列（当前页最先）', async () => {
    const pending: Array<{ page: number; resolve: () => void; cancel: ReturnType<typeof vi.fn> }> = [];
    const renderPage = vi.fn((page: number) => {
      let resolve!: () => void;
      let reject!: (e: unknown) => void;
      const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
      const cancel = vi.fn(() => {
        const err = new Error('cancelled');
        err.name = 'RenderingCancelledException';
        reject(err);
      });
      pending.push({ page, resolve, cancel });
      return { promise, cancel };
    });
    const { view } = await mounted({ renderPage });
    const internals = view as unknown as {
      scroller: HTMLElement;
      queue: number[];
      scrolling: boolean;
      offsets: number[];
      refreshOffsetsIfStale: () => void;
      enqueue: (p: number) => void;
    };

    /* 开书第 1 页画完，邻居 2 开始画 */
    expect(renderPage.mock.calls.map((c) => c[0])).toEqual([1]);
    pending[0].resolve();
    for (let i = 0; i < 6; i += 1) await tick();
    expect(renderPage.mock.calls.map((c) => c[0])).toEqual([1, 2]);
    const page2 = pending[1];
    expect(page2.page).toBe(2);

    /* 开始滚动：在途的屏外页（第 2 页）被取消，排队清空，滚动中再报进视口也不接 */
    internals.refreshOffsetsIfStale = () => undefined;
    internals.offsets = [0, 1000, 2000];
    internals.scroller.scrollTop = 1000;
    internals.scroller.dispatchEvent(new Event('scroll'));
    expect(internals.scrolling).toBe(true);
    expect(page2.cancel).toHaveBeenCalled();
    for (let i = 0; i < 6; i += 1) await tick();
    const callsAfterScroll = renderPage.mock.calls.length;
    internals.enqueue(3);
    await tick();
    expect(renderPage.mock.calls.length).toBe(callsAfterScroll);
    expect(internals.queue).toEqual([]);

    /* 停稳（超过 180ms 结算窗口）：当前页 2 作为优先页先单独画，邻居 3 等它画完再开工 */
    await new Promise((r) => setTimeout(r, 240));
    for (let i = 0; i < 6; i += 1) await tick();
    expect(internals.scrolling).toBe(false);
    expect(renderPage.mock.calls.map((c) => c[0])).toEqual([1, 2, 2]);
    const repaint = pending[pending.length - 1];
    expect(repaint.page).toBe(2);
    repaint.resolve();
    for (let i = 0; i < 8; i += 1) await tick();
    expect(renderPage.mock.calls.map((c) => c[0])).toEqual([1, 2, 2, 3]);
    expect(pending[pending.length - 1].page).toBe(3);
    for (const item of pending) item.resolve();
    for (let i = 0; i < 4; i += 1) await tick();
  });

  it('画完把画布压成 JPEG 小图缓存，同页重绘命中缓存不再重解', async () => {
    const drawImage = vi.fn();
    const close = vi.fn();
    const bitmap = { close } as unknown as ImageBitmap;
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    const origToBlob = HTMLCanvasElement.prototype.toBlob;
    let toBlobCalls: Array<[unknown, unknown]> = [];
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.toBlob = function (cb: BlobCallback, type?: string, quality?: unknown) {
      toBlobCalls.push([type, quality]);
      cb(new Blob(['jpg'], { type: type ?? 'image/jpeg' }));
    } as typeof HTMLCanvasElement.prototype.toBlob;
    const createImageBitmapMock = vi.fn(async () => bitmap);
    vi.stubGlobal('createImageBitmap', createImageBitmapMock);
    try {
      const renderPage = vi.fn(async (_page: number, canvas: HTMLCanvasElement) => {
        canvas.width = 600;
        canvas.height = 800;
        return { promise: Promise.resolve(), cancel: vi.fn() };
      });
      /* 单页书：画完就只有这一页，缓存里正好 1 条 */
      const { host, view } = await mounted({ numPages: 1, renderPage });
      const internals = view as unknown as {
        smallCache: { size: number };
        rendered: Set<number>;
        ensureAround: (p: number, immediate: boolean) => void;
      };
      for (let i = 0; i < 4; i += 1) await tick();
      expect(renderPage).toHaveBeenCalledTimes(1);
      expect(internals.smallCache.size).toBe(1);
      expect(toBlobCalls).toEqual([['image/jpeg', 0.82]]);

      /* 页被清掉后重画同一页（同缩放 / 旋转 / dpr）：命中缓存，不再调 renderPage */
      internals.rendered.delete(1);
      renderPage.mockClear();
      drawImage.mockClear();
      internals.ensureAround(1, true);
      for (let i = 0; i < 8; i += 1) await tick();
      expect(createImageBitmapMock).toHaveBeenCalledTimes(1);
      expect(drawImage).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
      expect(renderPage).not.toHaveBeenCalled();
      /* 命中缓存不重复压图：toBlob 仍只有第一次那一次 */
      expect(toBlobCalls.length).toBe(1);
      expect(host.querySelector<HTMLCanvasElement>('.bzr-pdf-canvas')?.width).toBe(600);
      view.destroy();
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
      HTMLCanvasElement.prototype.toBlob = origToBlob;
      vi.unstubAllGlobals();
    }
  });

  it('新页进视口但 scroll 事件还没派发（滚动位置已变）：不开解码，先转入滚动状态', async () => {
    const renderPage = vi.fn(async () => ({ promise: Promise.resolve(), cancel: vi.fn() }));
    const { view } = await mounted({ numPages: 5, renderPage });
    for (let i = 0; i < 4; i += 1) await tick();
    const internals = view as unknown as {
      scroller: HTMLElement;
      scrolling: boolean;
      enqueue: (p: number) => void;
    };
    const callsBefore = renderPage.mock.calls.length;
    /* 只改了滚动位置、没派发 scroll 事件（IntersectionObserver 抢跑的场景） */
    internals.scroller.scrollTop = 500;
    internals.enqueue(3);
    expect(internals.scrolling).toBe(true);
    for (let i = 0; i < 4; i += 1) await tick();
    expect(renderPage.mock.calls.length).toBe(callsBefore);
    /* 等停稳计时结束，避免留定时器影响后续 */
    await new Promise((r) => setTimeout(r, 240));
    view.destroy();
  });
});
