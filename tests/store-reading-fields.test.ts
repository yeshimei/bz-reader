/**
 * 读盘重建不能丢字段：`chapterSeconds` 与 `readthroughs`。
 *
 * 2026-12-10 真机发现：导出「阅读记录」里的「每章时长」永远是空的。
 * 造数时写进 `reading.chapterSeconds`，插件重载（=读一次盘）之后
 * `repo` 里的书就没有这个字段了——导出是从 repo 的 book 生成的。
 *
 * 同一条重建路径上还漏了 `readthroughs`（重读轮次，2026-11-27 加的），
 * 表现为「重读了一遍，重读历史没了」。
 */
import { describe, expect, it } from 'vitest';
import { sanitizeDataDetailed } from '../src/data/store';

function rawBook(reading: Record<string, unknown>): Record<string, unknown> {
  return {
    id: 'b1',
    meta: { title: '书' },
    fileRef: { vaultPath: '书.epub', format: 'epub', size: 1 },
    reading: {
      position: { percent: 0.5 },
      stats: { totalReadTime: 60, lastReadTime: 1, startReadTime: 1 },
      sessions: [],
      ...reading,
    },
    notes: { highlights: [], excerpts: [], bookmarks: [] },
    addedAt: 1,
    updatedAt: 1,
  };
}

function rebuild(reading: Record<string, unknown>): Record<string, unknown> {
  const r = sanitizeDataDetailed({ version: 1, schemaVersion: 2, books: [rawBook(reading)] });
  expect(r).toBeTruthy();
  expect(r?.data.books).toHaveLength(1);
  return (r?.data.books[0] as unknown as { reading: Record<string, unknown> }).reading;
}

describe('读盘重建 · reading 的附加字段', () => {
  it('每章时长保留（导出的「每章时长」要用）', () => {
    const reading = rebuild({ chapterSeconds: { 第一章: 1800, 第二章: 1925 } });
    expect(reading.chapterSeconds).toEqual({ 第一章: 1800, 第二章: 1925 });
  });

  it('每章时长里的坏值丢掉，别把 NaN 写进统计', () => {
    const reading = rebuild({ chapterSeconds: { 好: 60, 坏: 'x', 也有坏: null } });
    expect(reading.chapterSeconds).toEqual({ 好: 60 });
  });

  it('重读轮次保留（start / end）', () => {
    const reading = rebuild({ readthroughs: [{ start: 100, end: 200 }, { start: 300 }] });
    expect(reading.readthroughs).toEqual([{ start: 100, end: 200 }, { start: 300 }]);
  });

  it('重读轮次里的坏条目丢掉', () => {
    const reading = rebuild({ readthroughs: [{ start: 100 }, { start: 'x' }, null, { end: 5 }] });
    expect(reading.readthroughs).toEqual([{ start: 100 }]);
  });

  it('没有这两个字段时不塞空对象（老数据落盘一个字节不变）', () => {
    const reading = rebuild({});
    expect('chapterSeconds' in reading).toBe(false);
    expect('readthroughs' in reading).toBe(false);
  });
});
