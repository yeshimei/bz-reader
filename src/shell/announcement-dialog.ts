/* ============================================================
 * bz-reader · 公告弹窗（src/shell/announcement-dialog.ts）
 *
 * 与更新日志同一份在线数据（data/bzr-data 的 `announcement` 字段）。
 * 一条公告按 id 只弹一次，过截止日不弹；内容块支持文字 / 图片 /
 * 带链接的文字 / 视频。远端一律不可信：解析层已经卡过协议与长度，
 * 这里只负责画，链接统一走 openExternalUrl，不在弹窗里嵌 iframe。
 * ============================================================ */
import { uiModal } from '../core/ui/modal';
import { openExternalUrl } from '../core/links';
import { copyGroupNumber, copyGroupId } from './group';
import { ACCENT_VAR, shellAccentColor } from './theme-accent';
import { t, isChineseUI } from '../i18n';
import type { BzrAnnouncement, BzrAnnouncementBlock, BzrL10n } from '../data/bzr-data';

/** 授权服务公告里的 QQ 群动作：`qq-group:<群号>` → 复制群号，不打开浏览器 */
const QQ_GROUP_ACTION = 'qq-group:';

const PLAY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6.5v11l9-5.5-9-5.5z" fill="currentColor"/></svg>';
const DIRECT_VIDEO_RE = /\.(mp4|webm|ogv|ogg|mov)(\?.*)?$/i;

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;',
  );
}

function pick(text: BzrL10n): string {
  return isChineseUI() ? text.zh : text.en;
}

/** 站内动作块回调：settings 打开本插件设置；changelog 打开本插件更新日志 */
export interface AnnouncementDialogOpts {
  onSettings?: () => void;
  onChangelog?: () => void;
}

function blockHtml(block: BzrAnnouncementBlock, opts: AnnouncementDialogOpts): string {
  if (block.type === 'text') {
    return `<p class="bzs-ann-p">${esc(pick(block.text))}</p>`;
  }
  if (block.type === 'image') {
    return `<figure class="bzs-ann-fig"><img src="${esc(block.src)}" alt="${esc(t('announce.image'))}" loading="lazy" referrerpolicy="no-referrer"></figure>`;
  }
  if (block.type === 'link') {
    /* 复制群号是站内动作，不放外链箭头，免得看着像跳浏览器 */
    const arrow = block.href.startsWith(QQ_GROUP_ACTION)
      ? ''
      : '<span class="bzs-ann-link-arrow">↗</span>';
    return `<button class="bzs-ann-link" type="button" data-role="anopen" data-href="${esc(block.href)}">` +
      `<span class="bzs-ann-link-text">${esc(pick(block.text))}</span>` +
      arrow + '</button>';
  }
  if (block.type === 'action') {
    /* 本插件没有对应界面（回调缺省）就不渲染该块，不报错 */
    const cb = block.action === 'settings' ? opts.onSettings : block.action === 'changelog' ? opts.onChangelog : undefined;
    if (!cb) return '';
    return `<button class="bzs-ann-link bzs-ann-action" type="button" data-role="anaction" data-action="${block.action}">` +
      `<span class="bzs-ann-link-text">${esc(pick(block.text))}</span></button>`;
  }
  if (DIRECT_VIDEO_RE.test(block.href)) {
    return `<video class="bzs-ann-video" src="${esc(block.href)}" controls preload="metadata"></video>`;
  }
  return `<button class="bzs-ann-video-card" type="button" data-role="anopen" data-href="${esc(block.href)}">` +
    `<span class="bzs-ann-play">${PLAY_SVG}</span>` +
    `<span class="bzs-ann-video-text">${esc(t('announce.video'))}</span></button>`;
}

/** 授权公告级别 → 弹窗强调色（CSS 类 `bzs-ann-sev-<级别>`）；内置公告缺省 info。 */
export interface AnnouncementChrome {
  /** 是否允许主动关闭（× / 底部按钮 / 遮罩 / ESC） */
  closable: boolean;
  severity: 'info' | 'warning' | 'error';
}

/**
 * 由公告数据算弹窗行为：
 *   - dismissible=false 且带动作按钮（链接 / 视频卡片）→ 锁死，只能点动作收场；
 *   - dismissible=false 但没有动作按钮 → 仍留关闭出口，避免把弹窗卡死；
 *   - 直接内嵌播放的视频（.mp4 等）不算动作按钮。
 */
export function announcementChrome(
  a: Pick<BzrAnnouncement, 'blocks' | 'dismissible' | 'severity'>,
): AnnouncementChrome {
  const severity = a.severity === 'warning' || a.severity === 'error' ? a.severity : 'info';
  const hasAction = (a.blocks || []).some(
    (b) => b.type === 'link' || b.type === 'action' || (b.type === 'video' && !DIRECT_VIDEO_RE.test(b.href)),
  );
  const dismissible = a.dismissible !== false;
  return { closable: dismissible || !hasAction, severity };
}

/** 打开公告；调用方负责「是否已看过 / 是否过期 / 已读」的判断 */
export function openAnnouncementDialog(a: BzrAnnouncement, opts: AnnouncementDialogOpts = {}): void {
  const chrome = announcementChrome(a);
  const blocks = a.blocks.map((b) => blockHtml(b, opts)).join('');
  const title = a.title ? pick(a.title) : t('announce.title');
  const summary = a.summary ? `<p class="bzs-ann-summary">${esc(pick(a.summary))}</p>` : '';
  const modal = uiModal({
    title,
    head: false,
    className: `bzs-ann-dialog bzs-ann-sev-${chrome.severity}`,
    /* 不可关闭公告：遮罩 / ESC / × / 底部关闭都不给，只能点动作按钮收场 */
    closable: chrome.closable,
    content:
      '<div class="bzs-ann">' +
      '<div class="bzs-ann-head">' +
      '<div class="bzs-ann-brand"><span class="bzs-ann-seal">BZ</span>' +
      `<span class="bzs-ann-kicker">BZ READER · ${esc(t('announce.title'))}</span></div>` +
      (chrome.closable
        ? `<button class="bzs-ann-x" type="button" data-role="anclose"><span class="bzs-sr-only">${esc(t('announce.close'))}</span>×</button>`
        : '') +
      '</div>' +
      '<div class="bzs-ann-scroll">' +
      `<h1 class="bzs-ann-title">${esc(title)}</h1>${summary}` +
      `<div class="bzs-ann-body">${blocks}</div>` +
      '</div>' +
      (chrome.closable
        ? `<div class="bzs-ann-foot">` +
          `<button class="bzs-btn pri bzs-ann-close" type="button" data-role="anclose">${esc(t('announce.close'))}</button></div>`
        : '') +
      '</div>',
  });
  modal.mask.classList.add('bzs-ann-mask');
  const accent = shellAccentColor();
  if (accent) modal.popup.style.setProperty(ACCENT_VAR, accent);
  modal.popup.querySelectorAll<HTMLImageElement>('.bzs-ann-fig img').forEach((img) => {
    img.addEventListener('error', () => img.closest('.bzs-ann-fig')?.remove());
  });
  modal.popup.addEventListener('click', (e) => {
    const target = e.target as HTMLElement | null;
    if (!target?.closest) return;
    if (target.closest('[data-role="anclose"]')) {
      modal.close();
      return;
    }
    const action = target.closest<HTMLElement>('[data-role="anaction"]');
    if (action) {
      const which = action.dataset.action;
      const cb = which === 'settings' ? opts.onSettings : which === 'changelog' ? opts.onChangelog : undefined;
      if (!cb) return;
      modal.close();
      cb();
      return;
    }
    const open = target.closest<HTMLElement>('[data-role="anopen"]');
    if (open) {
      const href = open.dataset.href || '';
      if (!href) return;
      if (href.startsWith(QQ_GROUP_ACTION)) {
        const id = href.slice(QQ_GROUP_ACTION.length).trim();
        if (id) void copyGroupNumber(id);
        else void copyGroupId();
        /* 不可关闭公告：点动作就算「已读确认」，顺手关掉弹窗，别把人卡在里面 */
        if (!chrome.closable) modal.close();
        return;
      }
      void openExternalUrl(href);
      if (!chrome.closable) modal.close();
    }
  });
}
