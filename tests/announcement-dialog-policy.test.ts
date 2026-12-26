import { describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-stub'));

/* ============================================================
 * 公告的 dismissible / severity（tests/announcement-dialog-policy.test.ts）
 *
 * 2026-12-27：服务端公告的「允许用户关闭」和「级别」以前客户端忽略：
 *   - dismissible=false 仍带 × 和关闭按钮；
 *   - severity=warning/error 与 info 长得一样。
 * 现在：不可关闭且带动作按钮 → 锁死（点动作按钮完成并关闭）；
 *       不可关闭但没有动作按钮 → 仍留关闭出口，避免把弹窗卡死。
 * ============================================================ */

import { announcementChrome } from '../src/shell/announcement-dialog';
import type { BzrAnnouncement } from '../src/data/bzr-data';
import { makeApp, makePlugin } from './helpers/plugin-harness';

const textBlock = { type: 'text' as const, text: { zh: '正文', en: 'body' } };
const linkBlock = { type: 'link' as const, text: { zh: '联系作者', en: 'Contact' }, href: 'mailto:a@b.c' };

function ann(patch: Partial<BzrAnnouncement>): BzrAnnouncement {
  return { id: 'license:1', blocks: [textBlock], ...patch };
}

describe('announcementChrome：dismissible 判定', () => {
  it('缺省（没写 dismissible）→ 可关闭', () => {
    expect(announcementChrome(ann({})).closable).toBe(true);
  });

  it('dismissible=true → 可关闭', () => {
    expect(announcementChrome(ann({ dismissible: true, blocks: [textBlock, linkBlock] })).closable).toBe(true);
  });

  it('dismissible=false 且带动作按钮 → 锁死（只能点动作按钮收场）', () => {
    expect(announcementChrome(ann({ dismissible: false, blocks: [textBlock, linkBlock] })).closable).toBe(false);
  });

  it('dismissible=false 但没有动作按钮 → 仍留关闭出口', () => {
    expect(announcementChrome(ann({ dismissible: false })).closable).toBe(true);
  });

  it('视频卡片算动作按钮；直链内嵌视频不算', () => {
    const card = { type: 'video' as const, href: 'https://example.com/v' };
    const inline = { type: 'video' as const, href: 'https://example.com/v.mp4' };
    expect(announcementChrome(ann({ dismissible: false, blocks: [textBlock, card] })).closable).toBe(false);
    expect(announcementChrome(ann({ dismissible: false, blocks: [textBlock, inline] })).closable).toBe(true);
  });
});

describe('announcementChrome：severity 映射', () => {
  it('缺省 → info', () => {
    expect(announcementChrome(ann({})).severity).toBe('info');
  });

  it('warning / error 原样透传', () => {
    expect(announcementChrome(ann({ severity: 'warning' })).severity).toBe('warning');
    expect(announcementChrome(ann({ severity: 'error' })).severity).toBe('error');
  });
});

describe('服务端公告 → 弹窗数据', () => {
  it('透传 severity / dismissible，正文与按钮不变', () => {
    const plugin = makePlugin(makeApp());
    const out = plugin.licenseNoticeToAnnouncement({
      id: 'n1',
      severity: 'error',
      title: '停用',
      body: '请联系作者',
      actionLabel: '联系作者',
      actionUrl: 'mailto:a@b.c',
      dismissible: false,
      once: true,
      priority: 5,
    });
    expect(out.severity).toBe('error');
    expect(out.dismissible).toBe(false);
    expect(out.blocks[0]).toEqual({ type: 'text', text: { zh: '请联系作者', en: '请联系作者' } });
    expect(out.blocks[1]).toMatchObject({ type: 'link', href: 'mailto:a@b.c' });
  });
});