import { afterEach, describe, expect, it, vi } from 'vitest';
import { dispatchAction } from '../src/shell/actions';
import { setShellSource, type ShellSource } from '../src/shell/source';
import { setLocale } from '../src/i18n';

/* 下载任务永不结束：只关心点下去的那一下按钮有没有立刻切成「取消」 */
vi.mock('../src/data/local-ocr', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/local-ocr')>();
  return {
    ...actual,
    downloadUmiOcr: vi.fn(() => new Promise(() => undefined)),
  };
});

afterEach(() => {
  setShellSource(null);
  setLocale('zh');
});

describe('Umi-OCR 一键下载', () => {
  it('点下载后按钮立刻变成取消，而不是停在「下载」让用户再点一次报 download in progress', () => {
    setLocale('zh');
    setShellSource({ app: {} } as unknown as ShellSource);
    const out = { textContent: '' } as unknown as HTMLElement;
    const grp = { querySelector: () => out } as unknown as HTMLElement;
    const btn = {
      dataset: { act: 'umidownload' } as DOMStringMap,
      textContent: '下载',
      closest: () => grp,
    } as unknown as HTMLElement;

    dispatchAction('umidownload', btn);

    expect(btn.dataset.act).toBe('umicancel');
    expect(btn.textContent).toBe('取消');
    expect(out.textContent).toContain('0%');
  });
});