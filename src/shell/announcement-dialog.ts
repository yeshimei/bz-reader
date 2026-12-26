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

function blockHtml(block: BzrAnnouncementBlock): string {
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
  if (DIRECT_VIDEO_RE.test(block.href)) {
    return `<video class="bzs-ann-video" src="${esc(block.href)}" controls preload="metadata"></video>`;
  }
  return `<button class="bzs-ann-video-card" type="button" data-role="anopen" data-href="${esc(block.href)}">` +
    `<span class="bzs-ann-play">${PLAY_SVG}</span>` +
    `<span class="bzs-ann-video-text">${esc(t('announce.video'))}</span></button>`;
}

/** 打开公告；调用方负责「是否已看过 / 是否过期」的判断 */
export function openAnnouncementDialog(a: BzrAnnouncement): void {
  const blocks = a.blocks.map(blockHtml).join('');
  const title = a.title ? pick(a.title) : t('announce.title');
  const summary = a.summary ? `<p class="bzs-ann-summary">${esc(pick(a.summary))}</p>` : '';
  const modal = uiModal({
    title,
    head: false,
    className: 'bzs-ann-dialog',
    content:
      '<div class="bzs-ann">' +
      '<div class="bzs-ann-head">' +
      '<div class="bzs-ann-brand"><span class="bzs-ann-seal">BZ</span>' +
      `<span class="bzs-ann-kicker">BZ READER · ${esc(t('announce.title'))}</span></div>` +
      `<button class="bzs-ann-x" type="button" data-role="anclose"><span class="bzs-sr-only">${esc(t('announce.close'))}</span>×</button>` +
      '</div>' +
      '<div class="bzs-ann-scroll">' +
      `<h1 class="bzs-ann-title">${esc(title)}</h1>${summary}` +
      `<div class="bzs-ann-body">${blocks}</div>` +
      '</div>' +
      `<div class="bzs-ann-foot">` +
      `<button class="bzs-btn pri" type="button" data-role="anclose">${esc(t('announce.close'))}</button></div>` +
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
    const open = target.closest<HTMLElement>('[data-role="anopen"]');
    if (open) {
      const href = open.dataset.href || '';
      if (!href) return;
      if (href.startsWith(QQ_GROUP_ACTION)) {
        const id = href.slice(QQ_GROUP_ACTION.length).trim();
        if (id) void copyGroupNumber(id);
        else void copyGroupId();
        return;
      }
      void openExternalUrl(href);
    }
  });
}
