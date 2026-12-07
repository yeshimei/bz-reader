import { describe, expect, it } from 'vitest';
import {
  AI_LOG_MARK,
  aiConversationMarkdown,
  aiLogIdFor,
  upsertAiLogBlock,
} from '../src/data/ai-save';

/**
 * 浮框对话归档去重（fb-20261128-qqc-02）。
 *
 * 现状：浮框归档走纯追加，同一张卡关掉重开、再追一轮、再点归档，
 * 整场对话就在笔记里再写一遍，越积越多。修法：给浮框的卡算一个稳定的
 * 会话编号，归档改走「按编号原地替换」——和侧栏对话归档同一套。
 */

describe('aiLogIdFor · 一张卡一个稳定编号', () => {
  it('同一个键永远算出同一个编号', () => {
    expect(aiLogIdFor('ai|explain|mark-1|格物致知')).toBe(aiLogIdFor('ai|explain|mark-1|格物致知'));
  });

  it('不同键算出的编号不同', () => {
    expect(aiLogIdFor('ai|explain|mark-1|格物致知')).not.toBe(
      aiLogIdFor('ai|explain|mark-2|格物致知'),
    );
  });

  it('编号能直接写进块标记（不含空白）', () => {
    const id = aiLogIdFor('ai|explain|mark-1|一段带 \n 换行与空格的原文');
    expect(id).toMatch(/^float:[0-9a-f]+$/);
    expect(id).not.toMatch(/\s/);
    /* 64 位：32 位在几千张卡时碰撞概率已经可观，碰撞就是两张卡互相覆盖 */
    expect(id.slice('float:'.length)).toHaveLength(16);
  });
});

describe('浮框归档 · 同一张卡只留一份', () => {
  const turns = (ask: string, answer: string) => [
    { me: true, text: ask },
    { me: false, text: answer },
  ];
  const convo = (ask: string, answer: string, id: string, day = '2026-12-07'): string =>
    aiConversationMarkdown({
      bookTitle: '围城',
      day,
      chatId: id,
      turns: turns(ask, answer),
    });

  it('第一次归档：写进这本书记忆里的笔记', () => {
    const id = aiLogIdFor('ai|explain|mark-1|格物致知');
    const out = upsertAiLogBlock('# 围城\n\n我自己的笔记。\n', convo('问一', '答一', id), id);
    expect(out).toContain('我自己的笔记。');
    expect(out).toContain('## AI 对话');
    expect(out).toContain(`<!-- bz-reader:ai-log:${id} -->`);
  });

  it('追问之后再归档：原地换成带新轮次的那份，不追加第二份', () => {
    const id = aiLogIdFor('ai|explain|mark-1|格物致知');
    const first = upsertAiLogBlock('# 围城\n', convo('问一', '答一', id), id);
    const second = upsertAiLogBlock(first, convo('问一', '答一；追问：问二 答二', id), id);
    expect(second.split('## AI 对话')).toHaveLength(2);
    expect(second.split(AI_LOG_MARK)).toHaveLength(2);
    expect(second).toContain('问二');
  });

  it('关掉插件重启后再归档（内存里的归档状态没了）：仍认得出是同一张卡', () => {
    const id = aiLogIdFor('ai|explain|mark-1|格物致知');
    const first = upsertAiLogBlock('# 围城\n', convo('问一', '答一', id), id);
    /* 重启后只有文件里的块标记，没有内存状态——编号从卡键重算即可 */
    const again = aiLogIdFor('ai|explain|mark-1|格物致知');
    const second = upsertAiLogBlock(first, convo('问一', '答一（重答）', again), again);
    expect(second.split('## AI 对话')).toHaveLength(2);
    expect(second).toContain('答一（重答）');
  });

  it('两张不同的卡：各留各的，互不覆盖', () => {
    const a = aiLogIdFor('ai|explain|mark-1|第一段');
    const b = aiLogIdFor('ai|explain|mark-2|第二段');
    const first = upsertAiLogBlock('# 围城\n', convo('问一', '答一', a), a);
    const second = upsertAiLogBlock(first, convo('问二', '答二', b), b);
    expect(second.split('## AI 对话')).toHaveLength(3);
    expect(second).toContain('问一');
    expect(second).toContain('问二');
  });
});
