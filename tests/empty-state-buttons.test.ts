import { describe, expect, it } from 'vitest';
import { DEFAULT_SHELL_STATE } from '../src/shell/state';
import { viewLibrary } from '../src/shell/render/study';
import { t } from '../src/i18n';

/**
 * 空书库的两颗按钮（2026-12-03）。
 *
 * 首次打开 / 一本书都没有时，空态给「导入第一本书」和「观看视频教程」。
 * 导入那颗走应用内的导入页（data-act="import"），不是系统选文件夹；
 * 教程那颗走关于条的同一个出口（data-act="aboutvideo"）。
 * 别的空态（筛选没匹配、全归档）不是「新用户第一次进来」，不给这两颗。
 */
function emptyLib(): string {
  return viewLibrary({
    rows: [],
    total: 0,
    archived: 0,
    state: DEFAULT_SHELL_STATE,
    libraryKey: 'k',
  });
}

describe('空书库两颗按钮', () => {
  it('真·空库给导入 + 看教程两颗按钮', () => {
    const out = emptyLib();
    expect(out).toContain('bzs-empty-acts');
    expect(out).toContain('data-act="import"');
    expect(out).toContain('data-act="aboutvideo"');
    expect(out).toContain(t('shelf.empty.import'));
    expect(out).toContain(t('shelf.empty.tutorial'));
  });

  it('导入是主按钮，教程是次按钮', () => {
    const out = emptyLib();
    const tag = (act: string): string =>
      new RegExp(`<button[^>]*data-act="${act}"[^>]*>`).exec(out)?.[0] ?? '';
    expect(tag('import')).toContain('pri');
    expect(tag('aboutvideo')).toContain('bzs-btn');
    expect(tag('aboutvideo')).not.toContain('pri');
  });

  it('教程按钮带视频图标，不是一颗纯文字按钮', () => {
    const out = emptyLib();
    const btn = /<button[^>]*data-act="aboutvideo"[^>]*>([\s\S]*?)<\/button>/.exec(out)?.[1] ?? '';
    expect(btn).toContain('<svg');
  });

  it('空态文案不再教用户去点右上角导入', () => {
    expect(t('shelf.empty.all')).not.toContain('右上');
    expect(t('shelf.empty.allHint')).toContain('epub');
  });

  it('筛选没匹配的空态不给这两颗按钮', () => {
    const out = viewLibrary({
      rows: [],
      total: 3,
      archived: 0,
      state: DEFAULT_SHELL_STATE,
      libraryKey: 'k',
    });
    expect(out).not.toContain('data-act="aboutvideo"');
    expect(out).not.toContain('bzs-empty-acts');
  });
});
