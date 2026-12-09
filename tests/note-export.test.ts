/**
 * 一本书一份笔记：所有写笔记的入口共用同一套认领与保留规则。
 *
 * 这一组锁的是用户反馈「先书摘存笔记、再导出划线 → 同一本书两份文件」
 * 的整条链：路径规范化、按书 ID 认领、生成区 / 保留区分界、旧版文件迁移。
 */
import { describe, expect, it } from 'vitest';
import {
  appendBookNote,
  exportBookNotes,
  normalizeExportDir,
  resolveBookNote,
  type BookNoteRef,
} from '../src/data/export';
import type { ReaderBook } from '../src/data/schema';
import { addHighlight } from '../src/data/notes';
import { DEFAULT_SETTINGS, type ReaderSettings } from '../src/data/settings';
import { FakeAdapter } from './helpers/fake-adapter';
import { testBook } from './helpers/plugin-harness';

const EXPORT_END = '<!-- /bz-reader:export -->';
const EXPORT_START = '<!-- bz-reader:export -->';

function appOf(adapter: FakeAdapter): never {
  return { vault: { adapter } } as never;
}

function settings(dir = '书摘'): ReaderSettings {
  return { ...DEFAULT_SETTINGS, exportDir: dir };
}

function bookWith(id: string, title: string, author = '作者'): ReaderBook {
  const book = testBook(id, title);
  (book.meta as { author?: string }).author = author;
  addHighlight(book as never, { text: `${title}的一条划线`, cfiRange: `c-${id}`, chapterTitle: '第一章' });
  return book;
}

function refOf(book: ReaderBook): BookNoteRef {
  return { id: book.id, title: book.meta.title, author: book.meta.author };
}

/** 落盘文件列表（去掉原子写的 .tmp），排序后便于整体断言 */
function paths(adapter: FakeAdapter): string[] {
  return [...adapter.files.keys()].filter((p) => !p.endsWith('.tmp')).sort();
}

describe('导出目录规范化', () => {
  it('库根两种写法都是同一个地方', () => {
    expect(normalizeExportDir('/')).toBe('');
    expect(normalizeExportDir('')).toBe('');
    expect(normalizeExportDir('   ')).toBe('');
  });

  it('丢掉 .. / . / 隐藏段，与设置页同一口径', () => {
    /* 过滤段（不是做路径求值）：`..` 段丢掉、前一段留着，与设置页
       cleanDir 完全一致——两处只要一致就不会分裂，落点也不会跑出库。 */
    expect(normalizeExportDir('a/../b')).toBe('a/b');
    expect(normalizeExportDir('书摘/')).toBe('书摘');
    expect(normalizeExportDir('.hidden/x')).toBe('x');
    expect(normalizeExportDir('/书摘//')).toBe('书摘');
  });
});

describe('同一本书只落一份笔记', () => {
  it('先存书摘、再导出：一份文件，书摘留在保留区', async () => {
    const book = bookWith('b1', '书');
    const adapter = new FakeAdapter();
    const cfg = settings();

    const written = await appendBookNote(appOf(adapter), refOf(book), cfg, '「先存的一段」\n— 书 · 作者 · 第一章');
    expect(written).toBe('书摘/书.md');

    await exportBookNotes(appOf(adapter), book, cfg);

    expect(paths(adapter)).toEqual(['书摘/书.md']);
    const md = adapter.files.get('书摘/书.md') ?? '';
    expect(md).toContain('书的一条划线');
    expect(md).toContain('「先存的一段」');
    expect(md.indexOf(EXPORT_END)).toBeLessThan(md.indexOf('「先存的一段」'));
  });

  it('先导出、再存书摘、再导出：书摘不被整份重写冲掉', async () => {
    const book = bookWith('b1', '书');
    const adapter = new FakeAdapter();
    const cfg = settings();

    await exportBookNotes(appOf(adapter), book, cfg);
    await appendBookNote(appOf(adapter), refOf(book), cfg, '「后来补的一段」\n— 书 · 作者 · 第一章');
    await exportBookNotes(appOf(adapter), book, cfg);

    expect(paths(adapter)).toEqual(['书摘/书.md']);
    const md = adapter.files.get('书摘/书.md') ?? '';
    expect(md).toContain('书的一条划线');
    expect(md).toContain('「后来补的一段」');
  });

  it('导出后手写的批注也留在保留区', async () => {
    const book = bookWith('b1', '书');
    const adapter = new FakeAdapter();
    const cfg = settings();

    await exportBookNotes(appOf(adapter), book, cfg);
    const path = paths(adapter)[0]!;
    adapter.files.set(path, `${adapter.files.get(path)}\n> 我自己补的一段批注\n`);

    await exportBookNotes(appOf(adapter), book, cfg);

    expect(adapter.files.get(path)).toContain('我自己补的一段批注');
  });

  it('库根目录下两个入口落同一个地方', async () => {
    const book = bookWith('b1', '书');
    const adapter = new FakeAdapter();
    const cfg = settings('/');

    await appendBookNote(appOf(adapter), refOf(book), cfg, '「一段」\n— 书 · 作者 · 第一章');
    await exportBookNotes(appOf(adapter), book, cfg);

    expect(paths(adapter)).toEqual(['书.md']);
  });

  it('目录里有 .. 时按清洗后的路径落盘', async () => {
    const book = bookWith('b1', '书');
    const adapter = new FakeAdapter();
    const cfg = settings('a/../b');

    await appendBookNote(appOf(adapter), refOf(book), cfg, '「一段」\n— 书 · 作者 · 第一章');
    await exportBookNotes(appOf(adapter), book, cfg);

    expect(paths(adapter)).toEqual(['a/b/书.md']);
  });

  it('两本同名书各自一份，内容不串', async () => {
    const a = bookWith('b1', '活着');
    const b = bookWith('b2', '活着');
    const adapter = new FakeAdapter();
    const cfg = settings();

    const pa = await appendBookNote(appOf(adapter), refOf(a), cfg, '「甲书的句子」\n— 活着 · 作者 · 第一章');
    const pb = await appendBookNote(appOf(adapter), refOf(b), cfg, '「乙书的句子」\n— 活着 · 作者 · 第一章');

    expect(pa).not.toBe(pb);
    expect(adapter.files.get(pa)).toContain('甲书的句子');
    expect(adapter.files.get(pa)).not.toContain('乙书的句子');
    expect(adapter.files.get(pb)).toContain('乙书的句子');

    await exportBookNotes(appOf(adapter), a, cfg);
    await exportBookNotes(appOf(adapter), b, cfg);
    expect(paths(adapter)).toEqual(['书摘/活着 (2).md', '书摘/活着.md']);
  });

  it('书名全是非法字符时，两个入口用同一个兜底名', async () => {
    const book = bookWith('b1', '???');
    const adapter = new FakeAdapter();
    const cfg = settings();

    const path = await appendBookNote(appOf(adapter), refOf(book), cfg, '「一段」\n— 作者 · 第一章');
    await exportBookNotes(appOf(adapter), book, cfg);

    expect(paths(adapter)).toEqual([path]);
  });
});

describe('认领已有笔记', () => {
  it('旧版存笔记（无书 ID）被认领，内容搬到保留区，不生成第二份', async () => {
    const book = bookWith('b1', '书');
    const adapter = new FakeAdapter();
    const cfg = settings();
    adapter.files.set('书摘/书.md', '# 书\n\n「旧版存的一段话」\n— 书 · 作者 · 第一章\n');

    await exportBookNotes(appOf(adapter), book, cfg);

    expect(paths(adapter)).toEqual(['书摘/书.md']);
    const md = adapter.files.get('书摘/书.md') ?? '';
    expect(md).toContain('「旧版存的一段话」');
    expect(md).toContain(EXPORT_START);
  });

  it('别人的同名笔记不动，改写到 (2)', async () => {
    const book = bookWith('b1', '书');
    const adapter = new FakeAdapter();
    const cfg = settings();
    const mine = '# 我的读书笔记\n\n这段是我自己写的，不属于插件。\n';
    adapter.files.set('书摘/书.md', mine);

    await exportBookNotes(appOf(adapter), book, cfg);

    expect(adapter.files.get('书摘/书.md')).toBe(mine);
    expect(adapter.files.get('书摘/书 (2).md')).toContain(EXPORT_START);
  });

  it('书改名后认领旧文件，不再新建一份', async () => {
    const book = bookWith('b1', '旧书名');
    const adapter = new FakeAdapter();
    const cfg = settings();
    await exportBookNotes(appOf(adapter), book, cfg);

    const renamed: BookNoteRef = { id: book.id, title: '新书名', author: book.meta.author };
    const target = await resolveBookNote(appOf(adapter), renamed, cfg);

    expect(target.path).toBe('书摘/旧书名.md');
  });

  it('旧版导出（有标记、无书 ID、无结束标记）追加后补上结束标记', async () => {
    const book = bookWith('b1', '书');
    const adapter = new FakeAdapter();
    const cfg = settings();
    const legacy = `---\ntitle: "书"\n---\n${EXPORT_START}\n\n# 书\n\n> 旧导出的一条\n`;
    adapter.files.set('书摘/书.md', legacy);

    await appendBookNote(appOf(adapter), refOf(book), cfg, '「新存的一段」\n— 书 · 作者 · 第一章');

    const md = adapter.files.get('书摘/书.md') ?? '';
    expect(md).toContain(EXPORT_END);
    expect(md.indexOf(EXPORT_END)).toBeLessThan(md.indexOf('「新存的一段」'));

    await exportBookNotes(appOf(adapter), book, cfg);
    expect(adapter.files.get('书摘/书.md')).toContain('「新存的一段」');
  });

  /* 升级前 AI 会话「导出」写的是裸对话块，连 `# 书名` 都没有；不认领的话
     用户会看到「书名.md」（AI 对话）+「书名 (2).md」（导出的划线）两份。 */
  it('旧版 AI 落盘文件（只有对话块）也被认领', async () => {
    const book = bookWith('b1', '书');
    const adapter = new FakeAdapter();
    const cfg = settings();
    adapter.files.set(
      '书摘/书.md',
      [
        '## AI 对话 · 书 · 2025-01-01',
        '',
        '<!-- bz-reader:ai-log:c9 -->',
        '',
        '**你**：旧问',
        '',
        '<!-- bz-reader:ai-log -->',
        '',
      ].join('\n'),
    );

    await exportBookNotes(appOf(adapter), book, cfg);

    expect(paths(adapter)).toEqual(['书摘/书.md']);
    const md = adapter.files.get('书摘/书.md') ?? '';
    expect(md).toContain('旧问');
    expect(md).toContain('书的一条划线');
  });

  /* 空白文件没有归属证据：可能是用户自己建的空占位，不能占。 */
  it('空白同名文件不认领，让位成 (2)', async () => {
    const book = bookWith('b1', '书');
    const adapter = new FakeAdapter();
    const cfg = settings();
    adapter.files.set('书摘/书.md', '');

    await exportBookNotes(appOf(adapter), book, cfg);

    expect(adapter.files.get('书摘/书.md')).toBe('');
    expect(adapter.files.get('书摘/书 (2).md')).toContain(EXPORT_START);
  });

  /* AI 对话落在自己的子目录里，但认领规则与主目录一模一样。 */
  it('子目录（AI 对话）里同名两本书也各一份', async () => {
    const a = bookWith('b1', '活着');
    const b = bookWith('b2', '活着');
    const adapter = new FakeAdapter();
    const cfg = settings();
    const dir = '书摘/AI 对话';

    const pa = await appendBookNote(appOf(adapter), refOf(a), cfg, '甲书的对话', { dir });
    const pb = await appendBookNote(appOf(adapter), refOf(b), cfg, '乙书的对话', { dir });

    expect(pa).not.toBe(pb);
    expect(adapter.files.get(pa)).toContain('甲书的对话');
    expect(adapter.files.get(pb)).toContain('乙书的对话');
  });

  it('新建的追加文件带书 ID 与结束标记', async () => {
    const book = bookWith('b1', '书');
    const adapter = new FakeAdapter();

    await appendBookNote(appOf(adapter), refOf(book), settings(), '「第一段」\n— 书 · 作者 · 第一章');

    const md = adapter.files.get('书摘/书.md') ?? '';
    expect(md).toContain('bookId: "b1"');
    expect(md).toContain(EXPORT_START);
    expect(md).toContain(EXPORT_END);
  });

  it('同一场 AI 对话再归档只留一份', async () => {
    const book = bookWith('b1', '书');
    const adapter = new FakeAdapter();
    const cfg = settings();

    const block = (text: string): string =>
      [
        '## AI 对话 · 书 · 2026-12-09',
        '',
        '<!-- bz-reader:ai-log:c1 -->',
        '',
        `**你**：${text}`,
        '',
        '<!-- bz-reader:ai-log -->',
      ].join('\n');
    await appendBookNote(appOf(adapter), refOf(book), cfg, block('第一版'), { chatId: 'c1' });
    await appendBookNote(appOf(adapter), refOf(book), cfg, block('第二版'), { chatId: 'c1' });

    const md = adapter.files.get('书摘/书.md') ?? '';
    expect(md).toContain('第二版');
    expect(md).not.toContain('第一版');
    expect(md.match(/bz-reader:ai-log:c1/g)?.length).toBe(1);
  });
});
