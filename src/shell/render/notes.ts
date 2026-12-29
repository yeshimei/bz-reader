/* ============================================================
 * bz-reader · 笔记页（shell/render/notes.ts）
 *
 * 跨书汇总：一本书一组，卡片左缘是笔色竖线，与正文里的划线同源同值。
 * 有三块真实数据要照顾：
 *   1. 并没有「想法类型」，所以卡上只写「想 法」二字，不假装分五类
 *   2. 一条标注可能没有评论，这时卡片就只是引文
 *   3. 每日回顾从「有想法的那几条」里挑，没有就整块不出现
 * ============================================================ */
import { t } from '../../i18n';
import { HIGHLIGHT_COLORS, colorLabel } from '../../data/notes';
import type { IdeaTagStat } from '../../data/idea-tags';
import type { CrossSearchScope } from '../../ui/cross-search-scope';
import { can } from '../../data/entitlement';
import type { MarkRow } from '../domain';
import { filterMarks, fmtWhen, groupByBook } from '../domain';
import { allPicked } from '../note-select';
import { kbLinksHtml } from '../kb-links';
import { MAG, esc, ico } from './html';
import { ideaTextHtml } from './idea-inline';
import { rangeButtonHtml, rangePickListHtml } from './range-ui';
import { AutoList } from '../../ui/autolist';
import { NOTES_BATCH } from '../../ui/list-window';
import { setHtml } from '../../ui/dom';

export interface NotesView {
  marks: MarkRow[];
  filter: string;
  kw: string;
  /** 标签筛选：空 = 不筛；父标签带出所有子标签（2026-12-07） */
  tag: string;
  /** 当前范围里的标签（父级在前、多的在前），标签云据此排 */
  tags: IdeaTagStat[];
  tagOpen: boolean;
  /** 书名范围（2026-12-07）：全部 / 分类 / 指定几本 */
  range: CrossSearchScope;
  /** 范围勾选列表要列的书（含没有标注的书：先圈书再搜，书单不能少） */
  rangeBooks: Array<{ id: string; title: string }>;
  rangeTotal: number;
  rangePick: boolean;
  reviewIdx: number;
  /** 批量选择模式（标注多选） */
  select?: boolean;
  /** 已选中的标注 id */
  picked?: string[];
}

/** 一条标注卡；`showLoc` 为 false 时是详情弹层里用的紧凑版 */
export function noteCardHtml(m: MarkRow, showLoc = true, picked = false, select = false): string {
  const check = select
    ? `<button class="bzs-npick${picked ? ' on' : ''}" data-act="notepick" data-id="${esc(m.id)}"
        aria-pressed="${picked}"><span class="bzs-sr-only">${picked ? t('notes.unpick') : t('notes.pick')}</span>${picked ? '✓' : ''}</button>`
    : '';
  return `<div class="bzs-ncard${select ? ' pick' : ''}${picked ? ' on' : ''}" style="--c:${m.css}">
    ${check}
    <div class="tx"><span class="dot" style="background:${m.css}"></span>${esc(m.text)}</div>
    ${m.comment ? `<div class="cm"><b>${t('side.ideaTag')}</b><span class="cmm">${ideaTextHtml(m.comment)}</span></div>` : ''}
    ${kbLinksHtml(m.kb)}
    ${
      showLoc
        ? `<div class="loc"><span class="src">${esc(m.bookTitle)} · ${esc(m.chapterTitle)}</span></div>
            <div class="acts2">
              <button data-act="jumpmark" data-id="${esc(m.id)}" data-book="${esc(m.bookId)}">↪ ${t('notes.jump')}</button>
              <button data-act="copylink" data-id="${esc(m.id)}" data-book="${esc(m.bookId)}">⧉ ${t('notes.bilink')}${
                can('bilink') ? '' : `<i class="pro">${t('notes.pro')}</i>`
              }</button>
              <button data-act="copymarktext" data-id="${esc(m.id)}" data-book="${esc(m.bookId)}">${t('notes.copyText')}</button>
              <span class="when">${fmtWhen(m.createdAt)}</span>
            </div>`
        : ''
    }
  </div>`;
}

export function viewNotes(v: NotesView): string {
  const shown = filterMarks(v.marks, v.filter, v.kw, v.tag);
  const groups = groupByBook(shown);
  const select = v.select === true;
  const picked = v.picked ?? [];
  const shownIds = shown.map((m) => m.id);

  /* 每日回顾：只有写过想法的才值得回看。
     **从筛选后的 shown 里挑**（2026-12-07）：点了标签 / 颜色 / 关键词之后，
     回顾卡还展示一条没被选中的想法，会让人以为筛选没生效。

     **按日期轮**（P3-13）：以前是「顺序下一条」——翻一次就往前走一格，
     跟「每日」没有关系；第二天打开还停在上次那条的后面一条，永远轮不到
     真正没看过的那批。现在用「年内第几天」当种子：同一天稳定、隔天换一条，
     「下一条」在当天里继续往后走。
     选择模式下不出现：正在批量挑要删的，跳走干别的会中断。 */
  const recalls = shown.filter((m) => m.comment);
  const day = Math.floor(
    (Date.now() - new Date(new Date().getFullYear(), 0, 1).getTime()) / 86_400_000,
  );
  const reviewAt = recalls.length ? (day + v.reviewIdx) % recalls.length : 0;
  const rv = recalls.length ? recalls[reviewAt] : null;

  const review =
    rv && !select
      ? `<div class="bzs-review">
        <div class="kick">${t('notes.review.kick')}</div>
        <h3>${t('notes.review.title')}</h3>
        <div class="q">「${esc(rv.text)}」</div>
        <div class="acts">
          <button class="bzs-btn sm" data-act="reviewnext">${t('notes.review.next')}</button>
          <button class="bzs-btn sm" data-act="jumpmark" data-id="${esc(rv.id)}" data-book="${esc(rv.bookId)}">${t('notes.jump')}</button>
          <span class="idx">${reviewAt + 1} / ${recalls.length}</span>
        </div>
      </div>`
      : '';

  const chips = [
    `<button class="bzs-chip${v.filter === 'all' ? ' on' : ''}" data-act="notefilter" data-v="all">${t('notes.filter.all')}</button>`,
    `<button class="bzs-chip${v.filter === 'comment' ? ' on' : ''}" data-act="notefilter" data-v="comment">${t('notes.filter.comment')}</button>`,
    ...HIGHLIGHT_COLORS.map(
      (c) =>
        `<button class="bzs-chip${v.filter === c.value ? ' on' : ''}" data-act="notefilter" data-v="${c.value}"><span class="dot" style="--dot:${c.css}"></span>${colorLabel(c.value)}</button>`,
    ),
  ].join('');

  const selBar = select
    ? `<div class="bzs-nselbar">
        <span class="bzs-mini">${t('notes.selected', { n: picked.length })}</span>
        <span class="sp"></span>
        <button class="bzs-btn sm" data-act="noteall">${
          allPicked(picked, shownIds) ? t('notes.selectNone') : t('notes.selectAll')
        }</button>
        <button class="bzs-btn sm" data-act="notesel">${t('notes.exitSelect')}</button>
        <button class="bzs-btn sm danger" data-act="notedrop"${picked.length ? '' : ' disabled'}>${
          picked.length ? t('notes.deleteN', { n: picked.length }) : t('notes.delete')
        }</button>
      </div>`
    : '';

  const pickedSet = new Set(picked);
  const body = groups.length
    ? shown.length <= NOTES_BATCH
      ? groups
          .map(
            (g) => `<div class="bzs-nbook">
            <div class="bzs-nbook-h">
              <b>${esc(g.bookTitle)}</b><span class="bzs-mini">${t('notes.count', { n: g.items.length })}</span>
              <span class="sp"></span>
              <button class="bzs-btn sm" data-act="exportfile" data-id="${esc(g.bookId)}">${t('notes.exportThis')}</button>
            </div>
            <div class="bzs-ngrid">${g.items
              .map((m) => noteCardHtml(m, !select, pickedSet.has(m.id), select))
              .join('')}</div>
          </div>`,
          )
          .join('')
      : '<div class="bzs-nbooks" data-role="notesroot"></div>'
    : `<div class="bzs-empty">${t('notes.empty')}</div>`;

  /* 书名范围（2026-12-07）：按钮与勾选列表跟书架搜索共用（render/range-ui.ts），
     点开是原生菜单（全部 / 分类 / 指定几本），列表就地展开在页头下面。 */
  const rangeBtn = rangeButtonHtml(v.range, v.rangeTotal, 'noterange');
  const pickList = v.rangePick ? rangePickListHtml(v.range, v.rangeBooks, 'noterangepick') : '';

  /* 标签（2026-12-07，2026-12-09 改下拉）：有标签才出按钮；点开是一列
     限高内滚的标签（Obsidian 的标签列表样子），不再是铺满一行的胶囊云。
     点一枚就只留带它的标注（父标签连带子标签）；卡片正文里的标签走同一个动作。 */
  const tagPick = v.tags.length
    ? `<div class="bzs-tagpick">
        <button type="button" class="bzs-chip${
          v.tag ? ' on' : ''
        }" data-act="notetagmenu">${esc(t('notes.tags.n', { n: v.tags.length }))}</button>
        ${
          v.tagOpen
            ? `<div class="bzs-tagpop" role="listbox">
                <button type="button" class="bzs-tagpop-row${
                  v.tag ? '' : ' on'
                }" data-act="notetag" data-v="">${esc(t('notes.tags.all'))}</button>
                ${v.tags
                  .map(
                    (s) =>
                      `<button type="button" class="bzs-tagpop-row${
                        v.tag === s.tag ? ' on' : ''
                      }" data-act="notetag" data-v="${esc(s.tag)}"><span>#${esc(s.tag)}</span><i>${s.count}</i></button>`,
                  )
                  .join('')}
              </div>`
            : ''
        }
      </div>`
    : '';

  return `<div class="bzs-noteshead">
      <div class="bzs-well">${MAG}<input data-role="notekw" placeholder="${t('notes.search.ph')}" value="${esc(v.kw)}"></div>
      ${rangeBtn}
      ${chips}
      ${tagPick}
      <span style="flex:1"></span>
      <span class="bzs-mini">${t('notes.summary', {
        n: shown.length,
        ideas: v.marks.filter((m) => m.comment).length,
      })}</span>
      ${select ? '' : `<button class="bzs-round" data-act="notesel"><span class="bzs-sr-only">${t('notes.select')}</span><span class="bzs-sr-only">${t(
        'notes.select',
      )}</span>${ico('listchecks')}</button>`}
      <button class="bzs-btn sm pri" data-act="export">${t('notes.export')}</button>
    </div>
    ${pickList}
    ${selBar}
    ${review}
    ${body}`;
}

/**
 * 标签下拉夹进视口（2026-12-09）。
 *
 * 下拉按按钮左边对齐（`left: 0`）；按钮那枚 chip 落在行尾时（手机上
 * 一定如此），288px 宽会顶出屏幕右边，末几行文字直接被裁掉。所以挂载
 * 时量一次：右边放不下就往左挪，挪到视口左缘为止，绝不反向溢出。
 *
 * 只在打开时跑（没有下拉就立刻返回），每次重绘顺手调一次即可。
 */
export function fitTagPop(root: HTMLElement): void {
  const pop = root.querySelector<HTMLElement>('.bzs-tagpop');
  const pick = pop?.parentElement;
  if (!pop || !pick) return;
  pop.style.removeProperty('left');
  const pad = 8;
  const need = pop.getBoundingClientRect().width;
  const left = pick.getBoundingClientRect().left;
  const over = left + need - (window.innerWidth - pad);
  const shift = Math.min(over, Math.max(0, left - pad));
  if (shift > 0) pop.style.left = `${-shift}px`;
}

/**
 * 笔记页挂载钩子：跨书标注先画两批，滚到底再追加。
 * 书多时先分批追加「书」；单本书标注多时再对卡片分批，两层都不一次画完。
 */
export function attachNotesAuto(root: HTMLElement, v: NotesView): (() => void) | null {
  const host = root.querySelector<HTMLElement>('[data-role="notesroot"]');
  if (!host) return null;
  const shown = filterMarks(v.marks, v.filter, v.kw, v.tag);
  const groups = groupByBook(shown);
  if (!groups.length) return null;
  const select = v.select === true;
  const pickedSet = new Set(v.picked ?? []);
  const autos: { destroy: () => void }[] = [];
  let groupSentinel: HTMLElement | null = null;

  const paintGroup = (g: (typeof groups)[number]): void => {
    const block = createDiv();
    block.className = 'bzs-nbook';
    setHtml(
      block,
      `<div class="bzs-nbook-h">
        <b>${esc(g.bookTitle)}</b><span class="bzs-mini">${t('notes.count', { n: g.items.length })}</span>
        <span class="sp"></span>
        <button class="bzs-btn sm" data-act="exportfile" data-id="${esc(g.bookId)}">${t('notes.exportThis')}</button>
      </div><div class="bzs-ngrid"></div>`,
    );
    const grid = block.querySelector<HTMLElement>('.bzs-ngrid');
    if (!grid) return;
    let gridSentinel: HTMLElement | null = null;
    const paintCards = (batch: readonly MarkRow[]): void => {
      const temp = createDiv();
      setHtml(temp, batch.map((m) => noteCardHtml(m, !select, pickedSet.has(m.id), select)).join(''));
      while (temp.firstChild) {
        if (gridSentinel) grid.insertBefore(temp.firstChild, gridSentinel);
        else grid.appendChild(temp.firstChild);
      }
    };
    paintCards(g.items.slice(0, NOTES_BATCH));
    if (g.items.length > NOTES_BATCH) {
      const sentinel = createDiv();
      sentinel.className = 'bzs-auto-sentinel';
      grid.appendChild(sentinel);
      gridSentinel = sentinel;
      const auto = new AutoList<MarkRow>({
        host: grid,
        sentinel,
        items: g.items,
        start: NOTES_BATCH,
        batch: NOTES_BATCH,
        render: paintCards,
      });
      autos.push(auto);
    }
    if (groupSentinel) host.insertBefore(block, groupSentinel);
    else host.appendChild(block);
  };

  const paintGroups = (batch: readonly (typeof groups)[number][]): void => {
    for (const g of batch) paintGroup(g);
  };
  paintGroups(groups.slice(0, NOTES_BATCH));
  if (groups.length > NOTES_BATCH) {
    const sentinel = createDiv();
    sentinel.className = 'bzs-auto-sentinel';
    host.appendChild(sentinel);
    groupSentinel = sentinel;
    autos.push(
      new AutoList<(typeof groups)[number]>({
        host,
        sentinel,
        items: groups,
        start: NOTES_BATCH,
        batch: NOTES_BATCH,
        render: paintGroups,
      }),
    );
  }
  return () => {
    for (const auto of autos) auto.destroy();
  };
}
