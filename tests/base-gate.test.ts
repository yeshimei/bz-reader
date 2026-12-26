import { afterEach, describe, expect, it, vi } from 'vitest';
import { dispatchAction, isActiveBaseBook } from '../src/shell/actions';
import { BASE_ACTIVE_READER_SELECTOR } from '../src/data/base-features';
import { makeBook } from '../src/data/book-repo';
import { setShellSource, type ShellSource } from '../src/shell/source';
import { DEFAULT_SHELL_STATE, getState, setState } from '../src/shell/state';
import { setLocale } from '../src/i18n';

const notices = vi.hoisted(() => [] as string[]);
vi.mock('../src/core/notice', () => ({
  notify: (text: string) => void notices.push(text),
}));

const baseBook = makeBook('书库/我的书单.base', 'base');

function baseSource(): void {
  setShellSource({
    repo: { all: () => [baseBook] },
    openBookId: () => baseBook.id,
  } as unknown as ShellSource);
}

afterEach(() => {
  setShellSource(null);
  setState({ ...DEFAULT_SHELL_STATE });
  setLocale('zh');
  notices.length = 0;
  vi.unstubAllGlobals();
});

describe('base 书动作门控（活动阅读视图判定）', () => {
  it('活动叶为阅读视图且当前书是 base 时拦截划词 AI 与想法等不支持动作', () => {
    baseSource();
    vi.stubGlobal('document', {
      querySelector: (sel: string) => (sel === BASE_ACTIVE_READER_SELECTOR ? {} : null),
    });
    expect(isActiveBaseBook()).toBe(true);

    for (const act of ['selai', 'selidea', 'selreview', 'selbilink']) {
      dispatchAction(act, { dataset: {} } as unknown as HTMLElement);
    }
    expect(notices).toHaveLength(4);
    expect(notices[0]).toContain('base 书暂不支持');
    expect(getState().overlay).toBeNull();
  });

  it('活动叶不是阅读视图（如书架/设置）时不拦截', () => {
    baseSource();
    vi.stubGlobal('document', { querySelector: () => null });
    expect(isActiveBaseBook()).toBe(false);
    dispatchAction('selai', { dataset: {} } as unknown as HTMLElement);
    expect(notices).toEqual([]);
  });

  it('当前书不是 base 时即使阅读视图活动也不拦', () => {
    setShellSource({
      repo: { all: () => [makeBook('Books/围城.epub', 'epub')] },
      openBookId: () => makeBook('Books/围城.epub', 'epub').id,
    } as unknown as ShellSource);
    vi.stubGlobal('document', {
      querySelector: (sel: string) => (sel === BASE_ACTIVE_READER_SELECTOR ? {} : null),
    });
    expect(isActiveBaseBook()).toBe(false);
  });
});