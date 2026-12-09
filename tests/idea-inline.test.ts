import { describe, expect, it } from 'vitest';
import { ideaTextHtml } from '../src/shell/render/idea-inline';

/**
 * 想法正文里的行内标签（2026-12-09）。
 *
 * 作者的口径：标签不另起一排胶囊，就长在想法正文里，像 Obsidian 阅读态的
 * `#标签`。这一组锁住三件事：认得出的包成小标签、认不出的原样、每处都包。
 */

describe('ideaTextHtml · 行内标签', () => {
  it('标签包成一颗可点的小标签，其余正文原样', () => {
    const html = ideaTextHtml('父亲在饭桌上 #对话/父亲视角 说话');
    expect(html).toContain('>#对话/父亲视角</button>');
    expect(html).toContain('data-act="notetag" data-v="对话/父亲视角"');
    expect(html).toContain('父亲在饭桌上');
    expect(html).toContain('说话');
  });

  it('同一段里的每一处标签都包，不合并成一颗', () => {
    const html = ideaTextHtml('#a 与 #b');
    expect(html.match(/class="bzs-itag"/g)?.length).toBe(2);
  });

  it('网址里的 # 不算标签，原样留在正文里', () => {
    const html = ideaTextHtml('见 https://x.com/a#b 这段');
    expect(html).not.toContain('bzs-itag');
    expect(html).toContain('a#b');
  });

  it('没有标签时就是转义后的纯文本', () => {
    expect(ideaTextHtml('<b>x</b>')).toBe('&lt;b&gt;x&lt;/b&gt;');
  });

  it('正文里的 HTML 一并转义，标签里的字也不漏', () => {
    const html = ideaTextHtml('<i>#a</i>');
    expect(html).toContain('&lt;i&gt;');
    expect(html).toContain('&lt;/i&gt;');
  });

  it('不可点时用 span（只读场景不挂动作）', () => {
    const html = ideaTextHtml('#a', { clickable: false });
    expect(html).toContain('<span class="bzs-itag">#a</span>');
    expect(html).not.toContain('data-act');
  });

  it('空想法给空串', () => {
    expect(ideaTextHtml('')).toBe('');
    expect(ideaTextHtml(undefined)).toBe('');
  });
});
