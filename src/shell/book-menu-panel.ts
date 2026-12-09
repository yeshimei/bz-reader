/* ============================================================
 * 书卡菜单：桌面浮层（2026-12-09）
 *
 * 手机端仍走宿主原生 Menu；这里只在桌面把书卡菜单画成与原型一致的
 * 浮层：封面抬头、四段动作、分类下一层、短窗口内部滚动。
 *
 * 业务动作不在这里执行：`onAction` / `onAssignShelf` / `onCreateShelf`
 * 全部由 actions.ts 注入，面板只负责显示、定位、焦点与滚动。
 * ============================================================ */
import { setIcon } from 'obsidian';
import type { BookMenuAction, BookMenuItem } from './book-menu';
import type { BookRow } from './adapt';
import { bookMenuGroups, placeBookMenu } from './book-menu-layout';
import { t } from '../i18n';

export interface BookMenuShelfRow {
  name: string;
  count: number;
  checked: boolean;
  inbox: boolean;
}

export interface BookMenuModel {
  row: BookRow;
  items: BookMenuItem[];
  shelves: BookMenuShelfRow[];
}

export interface BookMenuPanelOptions {
  anchor: { x: number; y: number };
  trigger?: HTMLElement | null;
  getModel: () => BookMenuModel;
  /** 只处理菜单主层的业务动作；分类层由面板自己接管。 */
  onAction: (act: BookMenuAction) => void;
  onAssignShelf: (name: string) => void;
  /** 返回错误文案表示没建成；返回 null 表示成功。 */
  onCreateShelf: (name: string) => string | null;
  onManageShelf: () => void;
}

let activePanel: BookMenuPanel | null = null;

/** 插件卸载 / 视图关闭时统一收口，别把浮层留在 body 上。 */
export function closeBookMenuPanel(restoreFocus = true): void {
  activePanel?.close(restoreFocus);
  activePanel = null;
}

export function openBookMenuPanel(options: BookMenuPanelOptions): void {
  activePanel?.close(false);
  activePanel = new BookMenuPanel(options);
  activePanel.open();
}

function node<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = '',
): HTMLElementTagNameMap[K] {
  const el = createEl(tag);
  if (cls) el.className = cls;
  return el;
}

function textNode(tag: 'span' | 'b', cls: string, text: string): HTMLElement {
  const el = node(tag, cls);
  el.textContent = text;
  return el;
}

class BookMenuPanel {
  private readonly opts: BookMenuPanelOptions;
  private root: HTMLDivElement | null = null;
  private body: HTMLDivElement | null = null;
  private rail: HTMLDivElement | null = null;
  private thumb: HTMLDivElement | null = null;
  private trigger: HTMLElement | null = null;
  private mode: 'main' | 'shelf' = 'main';
  private newShelf = false;
  private newError = '';
  private scrollMain = 0;
  private scrollShelf = 0;

  constructor(opts: BookMenuPanelOptions) {
    this.opts = opts;
    this.trigger = opts.trigger ?? null;
  }

  open(): void {
    const root = node('div', 'bzs-bookmenu');
    root.setAttribute('role', 'menu');
    root.tabIndex = -1;
    this.root = root;
    document.body.appendChild(root);
    this.renderMain({ focus: false });
    /* 量尺寸前先藏起来：位置由 CSS 类给（left/top 8px），量完再按纯函数落点。
       内联那三行改类，是社区目录 lint 的要求（静态内联样式一律走类）。 */
    root.classList.add('is-measuring');

    const box = { width: root.offsetWidth, height: root.offsetHeight };
    const pos = placeBookMenu(
      this.opts.anchor,
      box,
      { width: window.innerWidth, height: window.innerHeight },
    );
    root.style.left = `${pos.left}px`;
    root.style.top = `${pos.top}px`;
    root.classList.remove('is-measuring');
    window.requestAnimationFrame(() => {
      if (!this.root) return;
      this.root.classList.add('is-open');
      this.syncScroll();
      this.focusFirst();
    });

    this.bind();
    this.trigger?.setAttribute('aria-expanded', 'true');
  }

  close(restoreFocus = true): void {
    if (!this.root) return;
    this.unbind();
    const root = this.root;
    const trigger = this.trigger;
    this.root = null;
    this.body = null;
    this.rail = null;
    this.thumb = null;
    this.trigger = null;
    root.remove();
    if (trigger?.isConnected) {
      trigger.setAttribute('aria-expanded', 'false');
      if (restoreFocus) trigger.focus({ preventScroll: true });
    }
    if (activePanel === this) activePanel = null;
  }

  private bind(): void {
    document.addEventListener('pointerdown', this.onPointerDown, true);
    document.addEventListener('keydown', this.onKeyDown, true);
    document.addEventListener('scroll', this.onScroll, true);
    window.addEventListener('resize', this.onResize);
  }

  private unbind(): void {
    document.removeEventListener('pointerdown', this.onPointerDown, true);
    document.removeEventListener('keydown', this.onKeyDown, true);
    document.removeEventListener('scroll', this.onScroll, true);
    window.removeEventListener('resize', this.onResize);
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (!this.root) return;
    const target = e.target;
    if (target instanceof Node && this.root.contains(target)) return;
    this.close(true);
  };

  private onScroll = (e: Event): void => {
    if (!this.root) return;
    const target = e.target;
    if (target instanceof Node && this.root.contains(target)) {
      this.syncScroll();
      return;
    }
    this.close(false);
  };

  private onResize = (): void => this.close(false);

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.root) return;
    const target = e.target as HTMLElement | null;
    const inInput = !!target?.matches('input');
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (inInput && this.newShelf) {
        this.cancelNewShelf();
      } else if (this.mode === 'shelf') {
        this.showMain('shelf');
      } else {
        this.close(true);
      }
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      this.close(true);
      return;
    }
    if (inInput || !target || !this.root.contains(target)) return;

    const items = this.navItems();
    const index = items.indexOf(target as HTMLButtonElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!items.length) return;
      e.preventDefault();
      const dir = e.key === 'ArrowDown' ? 1 : -1;
      const next = index < 0 ? (dir > 0 ? 0 : items.length - 1) : (index + dir + items.length) % items.length;
      this.focusItem(items[next]);
      return;
    }
    if (e.key === 'Home' || e.key === 'End') {
      if (!items.length) return;
      e.preventDefault();
      this.focusItem(e.key === 'Home' ? items[0] : items[items.length - 1]);
      return;
    }
    if (e.key === 'ArrowRight' && this.mode === 'main' && target.dataset.bmAct === 'shelf') {
      e.preventDefault();
      this.showShelf();
      return;
    }
    if (e.key === 'ArrowLeft' && this.mode === 'shelf') {
      e.preventDefault();
      this.showMain('shelf');
    }
  };

  private renderMain(opts: { focus?: boolean; focusAct?: string } = {}): void {
    const root = this.root;
    if (!root) return;
    if (this.mode === 'main' && this.body) this.scrollMain = this.body.scrollTop;
    this.mode = 'main';
    this.newShelf = false;
    this.newError = '';
    const model = this.opts.getModel();

    const head = this.buildHead(model.row);
    const body = this.buildBody();
    const groups = bookMenuGroups(model.items);
    groups.forEach((group, i) => {
      if (i > 0) body.appendChild(this.sep());
      for (const item of group) body.appendChild(this.buildAction(item, model.row));
    });
    this.replaceShell(head, body);

    body.scrollTop = this.scrollMain;
    body.addEventListener('scroll', this.syncScroll, { passive: true });
    this.syncScroll();
    if (opts.focus !== false) {
      if (opts.focusAct) this.focusByAct(opts.focusAct);
      else this.focusFirst();
    }
  }

  private renderShelf(opts: {
    focus?: boolean;
    focusCat?: string;
    focusNew?: boolean;
    keepValue?: string;
  } = {}): void {
    const root = this.root;
    if (!root) return;
    if (this.mode === 'shelf' && this.body) this.scrollShelf = this.body.scrollTop;
    this.mode = 'shelf';
    const model = this.opts.getModel();

    const head = this.buildShelfHead(model.row);
    const body = this.buildBody();
    for (const row of model.shelves) body.appendChild(this.buildShelfRow(row));
    body.appendChild(this.sep());
    if (this.newShelf) {
      body.appendChild(this.buildNewShelfForm(opts.keepValue ?? ''));
    } else {
      const add = this.buildAction(
        { act: 'shelf', title: t('shelves.assign.new'), icon: 'plus' },
        model.row,
        t('shelves.assign.new'),
        true,
      );
      add.dataset.bmAct = 'new-shelf';
      add.dataset.bmKey = 'new-shelf';
      add.addEventListener('click', (e) => {
        e.stopPropagation();
        this.newShelf = true;
        this.newError = '';
        this.renderShelf({ focusNew: true });
      });
      body.appendChild(add);
    }
    const manage = this.buildAction(
      { act: 'shelf', title: t('shelves.manage'), icon: 'settings' },
      model.row,
      t('shelves.manage'),
      true,
    );
    manage.dataset.bmAct = 'manage-shelf';
    manage.dataset.bmKey = 'manage-shelf';
    manage.addEventListener('click', (e) => {
      e.stopPropagation();
      this.close(false);
      this.opts.onManageShelf();
    });
    body.appendChild(manage);

    this.replaceShell(head, body);
    body.scrollTop = this.scrollShelf;
    body.addEventListener('scroll', this.syncScroll, { passive: true });
    this.syncScroll();
    if (opts.focus !== false) {
      if (opts.focusNew) this.focusNewShelf();
      else if (opts.focusCat) this.focusByCat(opts.focusCat);
      else this.focusFirst();
    }
  }

  private replaceShell(head: HTMLElement, body: HTMLDivElement): void {
    const root = this.root;
    if (!root) return;
    const rail = node('div', 'bzs-bm-rail');
    rail.setAttribute('aria-hidden', 'true');
    const thumb = node('div', 'bzs-bm-thumb');
    rail.appendChild(thumb);
    root.replaceChildren(head, body, rail);
    this.body = body;
    this.rail = rail;
    this.thumb = thumb;
  }

  private buildBody(): HTMLDivElement {
    const body = node('div', 'bzs-bm-body');
    body.dataset.bmBody = '1';
    return body;
  }

  private buildHead(row: BookRow): HTMLElement {
    const head = node('div', 'bzs-bm-head');
    const cover = node('span', 'bzs-bm-cover');
    cover.style.background = row.bg;
    cover.style.color = row.fg;
    if (row.coverUrl) {
      const img = createEl('img');
      img.src = row.coverUrl;
      img.alt = '';
      img.loading = 'lazy';
      cover.appendChild(img);
    } else {
      cover.textContent = row.glyph;
    }
    const info = node('span', 'bzs-bm-info');
    info.appendChild(textNode('b', 'bzs-bm-title', row.title));
    const sub = node('span', 'bzs-bm-sub');
    const dot = node('i', 'bzs-bm-dot');
    sub.appendChild(dot);
    sub.appendChild(
      document.createTextNode([row.author, statusText(row)].filter(Boolean).join(' · ')),
    );
    info.appendChild(sub);
    head.append(cover, info);
    if (row.archived) head.classList.add('is-archived');
    if (row.missing) head.classList.add('is-missing');
    if (row.status === 'done') head.classList.add('is-done');
    return head;
  }

  private buildShelfHead(row: BookRow): HTMLElement {
    const head = node('div', 'bzs-bm-subhead');
    const back = node('button', 'bzs-bm-back');
    back.type = 'button';
    back.tabIndex = -1;
    const backSr = node('span', 'bzs-sr-only');
    backSr.textContent = t('bookmenu.back');
    back.appendChild(backSr);
    setIcon(back, 'chevron-left');
    back.addEventListener('click', (e) => {
      e.stopPropagation();
      this.showMain('shelf');
    });
    const info = node('span', 'bzs-bm-info');
    info.appendChild(textNode('b', 'bzs-bm-title', t('bookmenu.shelf.title')));
    info.appendChild(
      textNode('span', 'bzs-bm-sub', `《${row.title}》 · ${t('bookmenu.shelf.multi')}`),
    );
    head.append(back, info);
    return head;
  }

  private buildAction(
    item: BookMenuItem,
    row: BookRow,
    label = item.title,
    plain = false,
  ): HTMLButtonElement {
    const btn = node('button', 'bzs-bm-item');
    btn.type = 'button';
    btn.tabIndex = -1;
    if (item.act === 'open') btn.classList.add('is-primary');
    btn.dataset.bmAct = item.act;
    btn.dataset.bmKey = item.act;
    btn.setAttribute('role', 'menuitem');
    if (item.disabled) {
      btn.disabled = true;
      btn.setAttribute('aria-disabled', 'true');
    }
    if (item.danger) btn.classList.add('is-danger');
    if (!plain && item.act === 'shelf') {
      btn.setAttribute('aria-haspopup', 'menu');
      btn.setAttribute('aria-expanded', 'false');
    }
    const icon = node('span', 'bzs-bm-ic');
    icon.setAttribute('aria-hidden', 'true');
    setIcon(icon, item.icon);
    const text = node('span', 'bzs-bm-label');
    text.textContent = label;
    btn.append(icon, text);

    const hint = plain ? '' : hintOf(item, row);
    if (hint) {
      const hintEl = node('span', 'bzs-bm-hint');
      hintEl.textContent = hint;
      if (item.act === 'fav' || item.act === 'done') hintEl.classList.add('is-accent');
      btn.appendChild(hintEl);
    }
    if (!plain && item.act === 'shelf') {
      const chev = node('span', 'bzs-bm-chev');
      chev.setAttribute('aria-hidden', 'true');
      setIcon(chev, 'chevron-right');
      btn.appendChild(chev);
    }
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (btn.disabled) return;
      if (!plain) this.activate(item.act);
    });
    return btn;
  }

  private buildShelfRow(row: BookMenuShelfRow): HTMLButtonElement {
    const btn = node('button', 'bzs-bm-item bzs-bm-cat');
    btn.type = 'button';
    btn.tabIndex = -1;
    btn.dataset.bmCat = row.name;
    btn.setAttribute('role', 'menuitemcheckbox');
    btn.setAttribute('aria-checked', String(row.checked));
    const icon = node('span', 'bzs-bm-ic');
    icon.setAttribute('aria-hidden', 'true');
    setIcon(icon, row.inbox ? 'inbox' : 'folder');
    const text = node('span', 'bzs-bm-label');
    text.textContent = row.name;
    const count = node('span', 'bzs-bm-count');
    count.textContent = String(row.count);
    btn.append(icon, text, count);
    if (row.checked) {
      const check = node('span', 'bzs-bm-check');
      check.setAttribute('aria-hidden', 'true');
      setIcon(check, 'check');
      btn.appendChild(check);
    }
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.opts.onAssignShelf(row.name);
      this.renderShelf({ focusCat: row.name });
    });
    return btn;
  }

  private buildNewShelfForm(value: string): HTMLFormElement {
    const form = node('form', 'bzs-bm-new');
    const wrap = node('div', 'bzs-bm-newline');
    const input = node('input', 'bzs-bm-input');
    input.type = 'text';
    input.id = 'bzs-bm-new-input';
    input.maxLength = 20;
    input.value = value;
    input.placeholder = t('bookmenu.new.ph');
    const label = node('label', 'bzs-sr-only');
    label.htmlFor = input.id;
    label.textContent = t('bookmenu.new.ph');
    const submit = node('button', 'bzs-bm-create');
    submit.type = 'submit';
    submit.tabIndex = -1;
    submit.textContent = t('bookmenu.new.create');
    const cancel = node('button', 'bzs-bm-cancel');
    cancel.type = 'button';
    cancel.tabIndex = -1;
    cancel.textContent = t('bookmenu.new.cancel');
    cancel.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cancelNewShelf();
    });
    wrap.append(label, input, submit, cancel);
    form.appendChild(wrap);
    if (this.newError) {
      const err = node('div', 'bzs-bm-error');
      err.textContent = this.newError;
      form.appendChild(err);
    }
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.submitNewShelf(input);
    });
    input.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          this.submitNewShelf(input);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          this.cancelNewShelf();
        }
      },
      true,
    );
    input.addEventListener('input', () => {
      if (!this.newError) return;
      this.newError = '';
      this.root?.querySelector('.bzs-bm-error')?.remove();
    });
    return form;
  }

  private submitNewShelf(input: HTMLInputElement): void {
    const name = input.value.trim();
    const error = this.opts.onCreateShelf(name);
    if (error) {
      this.newError = error;
      this.renderShelf({ focusNew: true, keepValue: input.value });
      return;
    }
    this.newShelf = false;
    this.newError = '';
    this.renderShelf({ focusCat: name });
  }

  private activate(act: BookMenuAction): void {
    if (act === 'shelf') {
      this.showShelf();
      return;
    }
    if (act === 'fav' || act === 'done') {
      this.opts.onAction(act);
      this.renderMain({ focusAct: act });
      return;
    }
    this.close(false);
    this.opts.onAction(act);
  }

  private showShelf(): void {
    if (this.mode === 'main' && this.body) this.scrollMain = this.body.scrollTop;
    this.newShelf = false;
    this.newError = '';
    this.scrollShelf = 0;
    this.renderShelf({ focus: true });
  }

  private showMain(focusAct?: string): void {
    if (this.body) this.scrollShelf = this.body.scrollTop;
    this.renderMain({ focusAct, focus: true });
  }

  private cancelNewShelf(): void {
    this.newShelf = false;
    this.newError = '';
    this.renderShelf({ focus: true });
  }

  private focusNewShelf(): void {
    const input = this.root?.querySelector<HTMLInputElement>('.bzs-bm-input');
    input?.focus({ preventScroll: true });
    if (input) input.setSelectionRange(input.value.length, input.value.length);
  }

  private focusByCat(name: string): void {
    const btn = this.navItems().find((el) => el.dataset.bmCat === name);
    if (btn) this.focusItem(btn);
    else this.focusFirst();
  }

  private focusByAct(act: string): void {
    const btn = this.navItems().find((el) => el.dataset.bmAct === act);
    if (btn) this.focusItem(btn);
    else this.focusFirst();
  }

  private focusFirst(): void {
    const items = this.navItems();
    if (items.length) this.focusItem(items[0]);
    else this.root?.focus({ preventScroll: true });
  }

  private focusItem(el: HTMLButtonElement): void {
    el.focus({ preventScroll: true });
    this.setRoving(el);
  }

  private setRoving(target: HTMLButtonElement): void {
    for (const btn of this.navItems()) btn.tabIndex = btn === target ? 0 : -1;
  }

  private navItems(): HTMLButtonElement[] {
    if (!this.root) return [];
    return Array.from(this.root.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
  }

  private sep(): HTMLDivElement {
    const sep = node('div', 'bzs-bm-sep');
    sep.setAttribute('aria-hidden', 'true');
    return sep;
  }

  private syncScroll = (): void => {
    const body = this.body;
    const rail = this.rail;
    const thumb = this.thumb;
    const root = this.root;
    if (!body || !rail || !thumb || !root) return;
    const max = body.scrollHeight - body.clientHeight;
    root.dataset.bmOverflow = max > 2 ? '1' : '0';
    root.dataset.bmScroll = max > 2 && body.scrollTop < max - 2 ? '1' : '0';
    const railH = Math.max(0, body.clientHeight - 8);
    rail.style.top = `${body.offsetTop + 4}px`;
    rail.style.height = `${railH}px`;
    const thumbH = Math.max(20, (railH * body.clientHeight) / body.scrollHeight);
    thumb.style.height = `${thumbH}px`;
    const travel = Math.max(0, railH - thumbH);
    const y = max > 0 ? (body.scrollTop / max) * travel : 0;
    thumb.style.transform = `translateY(${y}px)`;
    if (this.mode === 'main') this.scrollMain = body.scrollTop;
    else this.scrollShelf = body.scrollTop;
  };
}

function statusText(row: BookRow): string {
  if (row.archived) return t('shelf.filter.archived');
  if (row.missing) return t('shelf.missing');
  if (row.status === 'done') return t('shelf.badge.done');
  if (row.status === 'new') return t('shelf.filter.new');
  return `${t('shelf.filter.reading')} ${row.percent}%`;
}

function hintOf(item: BookMenuItem, row: BookRow): string {
  if (item.act === 'fav') return row.fav ? t('notice.fav.on') : '';
  if (item.act === 'done') return row.status === 'done' ? t('shelf.badge.done') : '';
  if (item.act === 'enrich') return t('bookmenu.hint.enrich');
  if (item.act === 'remove') return t('bookmenu.hint.archive');
  if (item.act === 'shelf') {
    if (!row.shelves.length) return t('shelves.title');
    return row.shelves.length > 1
      ? `${row.shelves[0]} +${row.shelves.length - 1}`
      : row.shelves[0];
  }
  return '';
}
