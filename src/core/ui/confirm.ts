/* ============================================================
 * bz-reader · 确认弹窗版式（src/core/ui/confirm.ts）
 *
 * 一个纯函数吐出整张卡的结构，壳层与阅读视图共用：
 *   · 壳层（书架 / 朗读 / 标注 / AI）——由 render/confirm-card 包一层遮罩；
 *   · 阅读视图（PDF 识别、预生成、本地备好）——由 askConfirm 走 uiModal。
 *
 * 为什么要有这一层：这些弹窗以前是「标题 + 一段 13px 行高 2 的长文 + 一排
 * 按钮」，读完仍不知道删了什么、花多少钱。这里把话说成结构——
 *   标题说会发生什么，说明只说影响，事实两栏、数字成块、危险只标一次。
 *
 * 文案全部由调用点传入（过 t()），本文件不持有任何一句中文。
 * ============================================================ */
import { uiModal } from './modal';

export interface ConfirmFact {
  k: string;
  v: string;
  /** 值用等宽字体（文件路径一类的机器串） */
  mono?: boolean;
  /** 值下面另起一行的机器串（文件路径） */
  path?: string;
}

export interface ConfirmStat {
  value: string;
  label: string;
}

export interface ConfirmStep {
  title: string;
  desc?: string;
}

export interface ConfirmAction {
  label: string;
  /** 本地回调标识（阅读视图用 data-role） */
  role?: string;
  /** 壳层动作表标识（用 data-act，交给全局动作分发） */
  act?: string;
  kind?: 'primary' | 'danger' | 'danger-solid' | 'ghost' | 'plain';
  disabled?: boolean;
  /** 必须与输入框逐字相同才可点：值原样挂在 data-gate 上 */
  gate?: string;
  /** 动作要带的 data-*（如 data-id / data-book），键不带前缀 */
  data?: Record<string, string>;
}

export interface ConfirmField {
  label: string;
  placeholder: string;
  /** 输入框的 data-role，默认 confirm-input */
  role?: string;
}

export interface ConfirmSpec {
  kicker?: string;
  /** 眉题用危险色（「危险操作 · 不可恢复」这类） */
  kickerTone?: 'danger';
  title: string;
  lead?: string;
  /** 批量对象的书名（露出来，别只说「这 7 本」） */
  chips?: { names: string[]; moreLabel?: string };
  facts?: ConfirmFact[];
  stats?: ConfirmStat[];
  quote?: { text: string; loc?: string };
  /** 多条引文（批量删除时列前几条） */
  quotes?: Array<{ text: string; loc?: string }>;
  /** 进度（0..1）与一句读数：续跑整章时先让人看到「备到哪了」 */
  progress?: { ratio: number; label: string };
  /** 二选一的行（继续 / 全部重做），比两颗并排按钮更容易读懂差别 */
  options?: Array<{ title: string; desc?: string; mark?: string; active?: boolean }>;
  notes?: string[];
  callouts?: Array<{ kind?: 'warn' | 'danger'; text: string }>;
  steps?: ConfirmStep[];
  field?: ConfirmField;
  /** 追加的整块 HTML（调用点自己负责转义与结构） */
  extra?: string;
  actions: ConfirmAction[];
  /** 卡片宽度档：480 / 520 / 560，缺省 520 */
  width?: number;
}

const WARN_ICON =
  '<svg class="bzr-cf-ic" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">' +
  '<path d="M8 5v4M8 11.4v.2"/><path d="M8 1.8 1.4 13.2h13.2L8 1.8Z"/></svg>';

/** 只转义这五个字符；引号也转，属性值才安全 */
function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function headHtml(spec: ConfirmSpec): string {
  const kickerCls = spec.kickerTone === 'danger' ? 'bzr-cf-kicker is-danger' : 'bzr-cf-kicker';
  const kicker = spec.kicker ? `<div class="${kickerCls}">${esc(spec.kicker)}</div>` : '';
  const lead = spec.lead ? `<p class="bzr-cf-lead">${esc(spec.lead)}</p>` : '';
  return `<header class="bzr-cf-hd">${kicker}<h1 class="bzr-cf-title">${esc(spec.title)}</h1>${lead}</header>`;
}

function factsHtml(facts: ConfirmFact[]): string {
  const rows = facts
    .map((f) => {
      const v = f.mono ? `<span class="bzr-cf-mono">${esc(f.v)}</span>` : esc(f.v);
      const path = f.path ? `<span class="bzr-cf-mono is-block">${esc(f.path)}</span>` : '';
      return `<div class="bzr-cf-fact"><span class="k">${esc(f.k)}</span><span class="v">${v}${path}</span></div>`;
    })
    .join('');
  return `<div class="bzr-cf-facts">${rows}</div>`;
}

function chipsHtml(chips: { names: string[]; moreLabel?: string }): string {
  const items = chips.names.map((n) => `<span class="bzr-cf-chip">${esc(n)}</span>`);
  if (chips.moreLabel) items.push(`<span class="bzr-cf-chip is-more">${esc(chips.moreLabel)}</span>`);
  return `<div class="bzr-cf-chips">${items.join('')}</div>`;
}

function statsHtml(stats: ConfirmStat[]): string {
  const cells = stats
    .map((s) => `<div class="bzr-cf-stat"><b>${esc(s.value)}</b><span>${esc(s.label)}</span></div>`)
    .join('');
  return `<div class="bzr-cf-stats">${cells}</div>`;
}

function quoteHtml(q: { text: string; loc?: string }): string {
  const loc = q.loc ? `<div class="bzr-cf-loc">${esc(q.loc)}</div>` : '';
  return `<blockquote class="bzr-cf-quote">${esc(q.text)}</blockquote>${loc}`;
}

function progressHtml(p: { ratio: number; label: string }): string {
  const pct = Math.max(0, Math.min(100, Math.round(p.ratio * 100)));
  return `<div class="bzr-cf-prog"><div class="bar"><i style="width:${pct}%"></i></div><div class="cap">${esc(p.label)}</div></div>`;
}

function optionsHtml(options: Array<{ title: string; desc?: string; mark?: string; active?: boolean }>): string {
  const rows = options
    .map((o) => {
      const cls = o.active ? 'bzr-cf-opt is-on' : 'bzr-cf-opt';
      const desc = o.desc ? `<span>${esc(o.desc)}</span>` : '';
      const mark = o.mark ? `<em>${esc(o.mark)}</em>` : '<em></em>';
      return `<div class="${cls}"><span class="dot"></span><div><b>${esc(o.title)}</b>${desc}</div>${mark}</div>`;
    })
    .join('');
  return `<div class="bzr-cf-opts">${rows}</div>`;
}

function stepsHtml(steps: ConfirmStep[]): string {
  const rows = steps
    .map((s, i) => {
      const n = String(i + 1).padStart(2, '0');
      const desc = s.desc ? `<span>${esc(s.desc)}</span>` : '';
      return `<li class="bzr-cf-step"><span class="n">${n}</span><div><b>${esc(s.title)}</b>${desc}</div></li>`;
    })
    .join('');
  return `<ol class="bzr-cf-steps">${rows}</ol>`;
}

function fieldHtml(field: ConfirmField): string {
  const role = field.role ?? 'confirm-input';
  return `<div class="bzr-cf-field"><label>${esc(field.label)}</label>` +
    `<input data-role="${esc(role)}" placeholder="${esc(field.placeholder)}" spellcheck="false" autocomplete="off"></div>`;
}

function actionsHtml(actions: ConfirmAction[]): string {
  const buttons = actions
    .map((a) => {
      const cls = ['bzr-cf-btn'];
      if (a.kind === 'primary') cls.push('is-primary');
      if (a.kind === 'danger' || a.kind === 'danger-solid') cls.push('is-danger');
      if (a.kind === 'danger-solid') cls.push('is-solid');
      if (a.kind === 'ghost') cls.push('is-ghost');
      const attrs: string[] = [];
      if (a.role) attrs.push(`data-role="${esc(a.role)}"`);
      if (a.act) attrs.push(`data-act="${esc(a.act)}"`);
      if (a.gate !== undefined) attrs.push(`data-gate="${esc(a.gate)}"`);
      for (const [k, v] of Object.entries(a.data ?? {})) attrs.push(`data-${esc(k)}="${esc(v)}"`);
      if (a.disabled || a.gate !== undefined) attrs.push('disabled');
      return `<button class="${cls.join(' ')}" ${attrs.join(' ')}>${esc(a.label)}</button>`;
    })
    .join('');
  return `<footer class="bzr-cf-ft">${buttons}</footer>`;
}

/**
 * 整张卡的结构。顺序固定：眉题/标题/说明 → 事实与数字 → 引文 → 步骤 →
 * 提示 → 输入 → 按钮。调用点不需要记住顺序，也就能保证十来个弹窗长得一样。
 */
export function confirmHtml(spec: ConfirmSpec): string {
  const blocks: string[] = [];
  if (spec.chips?.names.length) blocks.push(chipsHtml(spec.chips));
  if (spec.progress) blocks.push(progressHtml(spec.progress));
  if (spec.options?.length) blocks.push(optionsHtml(spec.options));
  if (spec.facts?.length) blocks.push(factsHtml(spec.facts));
  if (spec.stats?.length) blocks.push(statsHtml(spec.stats));
  if (spec.quote) blocks.push(quoteHtml(spec.quote));
  for (const q of spec.quotes ?? []) blocks.push(quoteHtml(q));
  if (spec.steps?.length) blocks.push(stepsHtml(spec.steps));
  for (const note of spec.notes ?? []) blocks.push(`<p class="bzr-cf-note">${esc(note)}</p>`);
  for (const c of spec.callouts ?? []) {
    const kind = c.kind === 'danger' ? 'is-danger' : 'is-warn';
    blocks.push(`<div class="bzr-cf-callout ${kind}">${WARN_ICON}<div>${esc(c.text)}</div></div>`);
  }
  if (spec.field) blocks.push(fieldHtml(spec.field));
  if (spec.extra) blocks.push(spec.extra);

  const body = blocks.length ? `<div class="bzr-cf-bd">${blocks.join('')}</div>` : '';
  return `<div class="bzr-cf">${headHtml(spec)}${body}${actionsHtml(spec.actions)}</div>`;
}

/**
 * 输入框门闩：正文输入与某个按钮的 `data-gate` 逐字相同时才放行。
 *
 * 以前是「点了才告诉你输错了」——输错一次弹一条通知，还得重新找输入框。
 * 现在按钮在输对之前就是灰的，一眼看得出还差一步。
 */
export function bindConfirmGate(root: HTMLElement): void {
  const input = root.querySelector<HTMLInputElement>('.bzr-cf-field input');
  if (!input) return;
  const gated = root.findAll('button[data-gate]') as HTMLButtonElement[];
  if (!gated.length) return;
  const sync = (): void => {
    const typed = input.value.trim();
    for (const btn of gated) btn.disabled = typed !== (btn.dataset.gate ?? '');
  };
  input.addEventListener('input', sync);
  sync();
}

/**
 * 阅读视图用：打开一张确认卡，点角色按钮即关闭并返回角色，点遮罩 / ESC 返回 null。
 *
 * 「先点开、再问」的场景在阅读视图里只有几个（识别、预生成、本地备好），
 * 以前每个都手搓一遍 Obsidian 原生弹窗，标题字号和按钮位置各不一样。
 */
export function askConfirm(spec: ConfirmSpec): Promise<string | null> {
  return new Promise((resolve) => {
    let picked: string | null = null;
    const opened = uiModal({
      content: confirmHtml(spec),
      maxWidth: spec.width ?? 480,
      className: 'bzr-cf-host',
      title: spec.title,
      onClose: () => resolve(picked),
    });
    bindConfirmGate(opened.popup);
    opened.popup.addEventListener('click', (e) => {
      const hit = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-role]');
      if (!hit || hit.disabled) return;
      picked = hit.dataset.role ?? null;
      opened.close();
    });
  });
}
