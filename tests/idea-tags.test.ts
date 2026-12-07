import { describe, expect, it } from 'vitest';
import {
  applyTagCompletion,
  collectIdeaTags,
  ideaTagMatches,
  ideaTagSuggestions,
  parseIdeaTags,
  tagQueryAt,
} from '../src/data/idea-tags';

/**
 * 想法标签（fb-20261127-qqg-06）。
 *
 * 作者的口径：不建标签库，想法正文里写 `#标签` 就算归类，父子用 `#父/子`。
 * 这一组锁住四件事：认得出、认不错、父级能带出子级、输入框打 `#` 时知道
 * 从哪个字符开始补全。
 */

describe('parseIdeaTags · 认得出来', () => {
  it('空格分隔的多个标签', () => {
    expect(parseIdeaTags('这是一条想法 #对话 #阅读')).toEqual(['对话', '阅读']);
  });

  it('父子标签原样保留', () => {
    expect(parseIdeaTags('#对话/父亲视角 和 #对话/孩子说话')).toEqual([
      '对话/父亲视角',
      '对话/孩子说话',
    ]);
  });

  it('行首紧贴文字的 # 也算（Obsidian 的标签写法）', () => {
    expect(parseIdeaTags('#重点 后面是正文')).toEqual(['重点']);
  });

  it('中文标点后面的标签也认', () => {
    expect(parseIdeaTags('想法。（#重点）、#次要；')).toEqual(['重点', '次要']);
  });

  it('标签允许数字、字母、下划线、连字符', () => {
    expect(parseIdeaTags('#2026-plan #v1_2 #标签2')).toEqual(['2026-plan', 'v1_2', '标签2']);
  });

  it('尾部标点不并进标签', () => {
    expect(parseIdeaTags('这条很重要 #重点，真的。')).toEqual(['重点']);
  });

  it('同一标签写两遍只算一个', () => {
    expect(parseIdeaTags('#a #a #b')).toEqual(['a', 'b']);
  });
});

describe('parseIdeaTags · 不误认', () => {
  it('URL 里的 # 片段不算标签', () => {
    expect(parseIdeaTags('参考 https://example.com/page#section 这段')).toEqual([]);
  });

  it('「# 标题」这种带空格的 Markdown 标题不算标签', () => {
    expect(parseIdeaTags('# 一级标题\n正文')).toEqual([]);
  });

  it('空想法 / 没写标签', () => {
    expect(parseIdeaTags('')).toEqual([]);
    expect(parseIdeaTags(undefined)).toEqual([]);
    expect(parseIdeaTags(null)).toEqual([]);
  });
});

describe('ideaTagMatches · 父标签带出子标签', () => {
  const tags = ['对话/父亲视角', '对话/孩子说话', '阅读'];

  it('父标签命中所有子标签', () => {
    expect(ideaTagMatches(tags, '对话')).toBe(true);
  });

  it('带 # 或末尾斜杠的筛选词同样命中', () => {
    expect(ideaTagMatches(tags, '#对话')).toBe(true);
    expect(ideaTagMatches(tags, '对话/')).toBe(true);
  });

  it('子标签只命中自己，不反向命中父标签', () => {
    expect(ideaTagMatches(tags, '对话/父亲视角')).toBe(true);
    expect(ideaTagMatches(['对话'], '对话/父亲')).toBe(false);
  });

  it('前缀相同但不是一层的不算', () => {
    expect(ideaTagMatches(tags, '对话/父')).toBe(false);
  });
});

describe('collectIdeaTags · 全库汇总', () => {
  it('计数、补出父级、父在子前面', () => {
    const out = collectIdeaTags([
      '#对话/父亲视角',
      '#对话/父亲视角',
      '#对话/孩子说话',
      '#阅读',
    ]);
    expect(out.map((t) => t.tag)).toEqual(['对话', '阅读', '对话/父亲视角', '对话/孩子说话']);
    expect(out.find((t) => t.tag === '对话')?.count).toBe(3);
    expect(out.find((t) => t.tag === '对话/父亲视角')?.count).toBe(2);
  });

  it('标签已经写在正文里时按真实次数算，不再叠加子级', () => {
    const out = collectIdeaTags(['#对话 #对话/父亲', '#对话/父亲']);
    expect(out.find((t) => t.tag === '对话')?.count).toBe(3);
  });

  it('没有标签时给空列表', () => {
    expect(collectIdeaTags(['', undefined, '纯想法'])).toEqual([]);
  });
});

describe('ideaTagSuggestions · # 补全候选', () => {
  const all = collectIdeaTags(['#对话/父亲视角', '#对话/孩子说话', '#对话', '#阅读', '#重点']);

  it('刚打一个 # 时列出全部（父级在前）', () => {
    expect(ideaTagSuggestions(all, '').map((t) => t.tag)).toEqual([
      '对话',
      '重点',
      '阅读',
      '对话/孩子说话',
      '对话/父亲视角',
    ]);
  });

  it('继续打字按前缀过滤，大小写不敏感', () => {
    expect(ideaTagSuggestions(all, '对').map((t) => t.tag)).toEqual([
      '对话',
      '对话/孩子说话',
      '对话/父亲视角',
    ]);
    expect(ideaTagSuggestions(collectIdeaTags(['#Tag']), 'ta').map((t) => t.tag)).toEqual(['Tag']);
  });

  it('打了父级斜杠只留子标签', () => {
    expect(ideaTagSuggestions(all, '对话/').map((t) => t.tag)).toEqual([
      '对话/孩子说话',
      '对话/父亲视角',
    ]);
  });

  it('候选条数有上限', () => {
    expect(ideaTagSuggestions(all, '', 2)).toHaveLength(2);
  });
});

describe('tagQueryAt · 光标前正在打的标签', () => {
  const at = (text: string, caret = text.length) => tagQueryAt(text, caret);

  it('刚打 #：从 # 开始替换，已输入为空', () => {
    expect(at('想法 #')).toEqual({ start: 3, typed: '', end: 4 });
  });

  it('打了几个字：带上已输入内容', () => {
    expect(at('想法 #对话')).toEqual({ start: 3, typed: '对话', end: 6 });
  });

  it('光标停在标签中间也认，并标出后面还连着的半截标签', () => {
    expect(at('想法 #对话 后面', 5)).toEqual({ start: 3, typed: '对', end: 6 });
  });

  it('# 前是字母（网址 / 代码）不触发', () => {
    expect(at('abc#def')).toBeNull();
  });

  it('# 和光标之间有空格：这一轮已经结束了', () => {
    expect(at('#对话 后面')).toBeNull();
  });

  it('行首与全角括号后都认', () => {
    expect(at('#标')).toEqual({ start: 0, typed: '标', end: 2 });
    expect(at('（#标')).toEqual({ start: 1, typed: '标', end: 3 });
  });

  it('光标在 # 之前不触发', () => {
    expect(at('想法 #对话', 2)).toBeNull();
  });

  it('第二个 # 之前有空格时取最近的那个', () => {
    expect(at('#a #b')).toEqual({ start: 3, typed: 'b', end: 5 });
  });
});

describe('applyTagCompletion · 只替换正在打的那一段', () => {
  it('把 #已输入 换成完整标签并补一个空格', () => {
    const text = '想法 #对';
    const q = tagQueryAt(text)!;
    expect(applyTagCompletion(text, q, '对话/父亲视角')).toEqual({
      text: '想法 #对话/父亲视角 ',
      caret: '想法 #对话/父亲视角 '.length,
    });
  });

  it('标签后面的半句原样保留，不叠两个空格', () => {
    const text = '#对 后面还有字';
    const q = tagQueryAt(text, 2)!;
    expect(applyTagCompletion(text, q, '对话')).toEqual({
      text: '#对话 后面还有字',
      caret: 3,
    });
  });

  it('光标停在旧标签中间：整段一起换掉，不留下半截', () => {
    const text = '想法 #对号 正文';
    const q = tagQueryAt(text, 5)!;
    expect(applyTagCompletion(text, q, '对话')).toEqual({
      text: '想法 #对话 正文',
      caret: 6,
    });
  });
});
