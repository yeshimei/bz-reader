/**
 * AI 会话导出（书架「对话」页）与书摘笔记走同一份文件。
 *
 * 2026-12-09 之前它直接拼「导出目录 + 书名」裸写：文件没有书 ID，导出
 * 认不出，同一本书会多出一份；导出重写还会把这段对话冲掉。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dispatchAction } from '../src/shell/actions';
import { DEFAULT_SHELL_STATE, setState } from '../src/shell/state';
import { setShellSource, type ShellSource } from '../src/shell/source';
import { DEFAULT_SETTINGS } from '../src/data/settings';
import { seedAiSessions } from '../src/data/ai-session';
import { exportBookNotes } from '../src/data/export';
import { addHighlight } from '../src/data/notes';
import { FakeAdapter } from './helpers/fake-adapter';
import { makeApp, makeStore, testBook } from './helpers/plugin-harness';

vi.mock('../src/data/entitlement', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/entitlement')>();
  return { ...actual, can: () => true };
});

afterEach(() => {
  setShellSource(null);
  setState({ ...DEFAULT_SHELL_STATE });
  seedAiSessions([]);
});

describe('AI 会话导出 · 落进同一份书摘笔记', () => {
  it('新建时带书 ID 与插件标记；再导出整本仍然一份，对话还在', async () => {
    const book = testBook('b1', '围城');
    addHighlight(book as never, { text: '围城的一条划线', cfiRange: 'c1', chapterTitle: '第一章' });
    const adapter = new FakeAdapter();
    setShellSource({
      app: makeApp({ adapter }),
      repo: { all: () => [book], byId: (id: string) => (id === 'b1' ? book : undefined) },
      store: makeStore(),
      settings: () => ({ ...DEFAULT_SETTINGS, exportDir: '书摘' }),
      openBook: () => undefined,
      setGoal: () => undefined,
    } as unknown as ShellSource);
    seedAiSessions([
      {
        id: 's1',
        bookId: 'b1',
        bookTitle: '围城',
        kind: 'explain',
        when: 1,
        turns: [
          { me: true, text: '问一句' },
          { me: false, text: '答一句' },
        ],
      },
    ]);
    setState({ ...DEFAULT_SHELL_STATE, aiExport: { title: '导出', ids: ['s1'] } });

    dispatchAction('aiexportok', { dataset: {} } as unknown as HTMLElement);

    await vi.waitFor(() => expect(adapter.files.has('书摘/围城.md')).toBe(true));
    const md = adapter.files.get('书摘/围城.md') ?? '';
    expect(md).toContain('bookId: "b1"');
    expect(md).toContain('<!-- bz-reader:export -->');
    expect(md).toContain('问一句');

    await exportBookNotes(makeApp({ adapter }), book as never, {
      ...DEFAULT_SETTINGS,
      exportDir: '书摘',
    });

    const files = [...adapter.files.keys()].filter((p) => p.endsWith('.md') && p.startsWith('书摘/'));
    expect(files).toEqual(['书摘/围城.md']);
    const after = adapter.files.get('书摘/围城.md') ?? '';
    expect(after).toContain('围城的一条划线');
    expect(after).toContain('问一句');
  });
});
