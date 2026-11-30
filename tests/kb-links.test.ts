import { describe, expect, it } from 'vitest';
import type { KbLink } from '../src/data/schema';
import { kbViewButtonsHtml } from '../src/shell/kb-links';

/**
 * 划线底部的「查看名词 / 查看段落」（2026-11-30）。
 *
 * 点划线弹出的想法气泡、侧栏的划线列表，最下面都放这一行：点它才打开知识盒
 * 那篇笔记的预览窗。它是**动作**不是标签，所以文案要说清「查看」，而不是
 * 只写一个类型名。笔记名跟在后面，是为了两条划线都存过时还分得清是哪一篇。
 */
const term = (path: string, at = 1): KbLink => ({ kind: 'term', path, at });
const passage = (path: string, at = 2): KbLink => ({ kind: 'passage', path, at });

describe('kbViewButtonsHtml · 划线最下面的查看按钮', () => {
  it('没有链接：不出这一行（调用方不用自己判空）', () => {
    expect(kbViewButtonsHtml(undefined)).toBe('');
    expect(kbViewButtonsHtml([])).toBe('');
  });

  it('名词：一颗「查看名词 · 心流」，动作仍是 kbopen', () => {
    const html = kbViewButtonsHtml([term('文献/心流.md')]);
    expect(html).toContain('data-act="kbopen"');
    expect(html).toContain('data-path="文献/心流.md"');
    expect(html).toContain('查看名词 · 心流');
    expect(html).toContain('is-term');
  });

  it('段落：写「查看段落」，带自己的类', () => {
    const html = kbViewButtonsHtml([passage('文献/注意力.md')]);
    expect(html).toContain('查看段落 · 注意力');
    expect(html).toContain('is-passage');
  });

  it('两颗都存过：各一颗，顺序跟数据走', () => {
    const html = kbViewButtonsHtml([term('文献/心流.md'), passage('文献/注意力.md')]);
    expect(html.match(/data-act="kbopen"/g)).toHaveLength(2);
    expect(html.indexOf('查看名词')).toBeLessThan(html.indexOf('查看段落'));
  });

  it('不挂悬停气泡属性（仓库硬规则）', () => {
    const html = kbViewButtonsHtml([term('a.md')]);
    expect(html).not.toContain(' title=');
    expect(html).not.toContain('aria-label=');
  });
});
