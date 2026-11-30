import { describe, expect, it } from 'vitest';
import { parseMiniHtml } from './helpers/dom-stub';
import { endpointToCharOffset, findQuoteAt, sameText, textAtOffset } from '../src/engine/pdf/char-offset';

/**
 * 造一页 pdf.js 形状的文字层：每个词一个 span，行末一个 `<br>`。
 * 迷你 DOM 不是标准 Node，转型只为了让函数签名在测试里可用。
 */
function textLayer(html: string): { layer: Node } {
  /* 迷你 DOM 桩不支持 .class 选择器，直接取 body 下第一个 div */
  const doc = parseMiniHtml(`<div>${html}</div>`);
  const layer = doc.body.children[0];
  if (!layer) throw new Error('textLayer 没造出来');
  return { layer: layer as unknown as Node };
}

function span(layer: Node, index: number): Node {
  return (layer as unknown as { children: Node[] }).children[index];
}

describe('pdf 文字层字符偏移', () => {
  it('文本节点端点：前面所有字的数量和 + 节点内下标', () => {
    const { layer } = textLayer('<span>甲乙</span><span>丙丁</span>');
    const second = span(layer, 1);
    const text = (second as unknown as { childNodes: Node[] }).childNodes[0];
    expect(endpointToCharOffset(layer, text, 0)).toBe(2);
    expect(endpointToCharOffset(layer, text, 1)).toBe(3);
  });

  it('元素端点（span 之间）：偏移按子节点下标折算，不按字数', () => {
    const { layer } = textLayer('<span>甲乙</span><span>丙丁</span>');
    /* 拖到两个 span 之间：Range 端点会是文字层本身，offset = 1 */
    expect(endpointToCharOffset(layer, layer, 1)).toBe(2);
    expect(endpointToCharOffset(layer, layer, 0)).toBe(0);
    expect(endpointToCharOffset(layer, layer, 2)).toBe(4);
  });

  it('元素端点（span 自己）：只算子节点下标以内的字', () => {
    const { layer } = textLayer('<span>甲乙</span><span>丙丁</span>');
    const first = span(layer, 0);
    expect(endpointToCharOffset(layer, first, 0)).toBe(0);
    expect(endpointToCharOffset(layer, first, 1)).toBe(2);
  });

  it('行末 <br> 不算字：端点落在它后面，偏移等于本行字数', () => {
    const { layer } = textLayer('<span>甲乙</span><br><span>丙丁</span>');
    expect(endpointToCharOffset(layer, layer, 2)).toBe(2);
    expect(endpointToCharOffset(layer, layer, 3)).toBe(4);
  });

  it('下标越界会被夹到节点长度，不会把偏移顶到层尾', () => {
    const { layer } = textLayer('<span>甲乙</span>');
    const text = (span(layer, 0) as unknown as { childNodes: Node[] }).childNodes[0];
    expect(endpointToCharOffset(layer, text, 99)).toBe(2);
    expect(endpointToCharOffset(layer, layer, 99)).toBe(2);
  });

  it('容器不在这一层里：返回 null，调用方据此放弃', () => {
    const { layer } = textLayer('<span>甲乙</span>');
    const other = parseMiniHtml('<div><span>别处</span></div>').querySelector('span');
    expect(endpointToCharOffset(layer, other as unknown as Node, 0)).toBeNull();
  });

  it('按偏移取原文：口径与累计一致', () => {
    const { layer } = textLayer('<span>甲乙</span><span>丙丁</span>');
    expect(textAtOffset(layer, 1, 3)).toBe('乙丙');
    expect(textAtOffset(layer, 2, 4)).toBe('丙丁');
    expect(textAtOffset(layer, 0, 99)).toBe('甲乙丙丁');
  });

  it('原文核对忽略空白差异', () => {
    expect(sameText('甲乙 丙丁', '甲乙丙丁')).toBe(true);
    expect(sameText('甲乙丙丁', '甲乙丙戊')).toBe(false);
    /* 空原文本身是合法的「两段都空」，调用方自己决定要不要核对 */
    expect(sameText('', '')).toBe(true);
    expect(sameText('甲乙', '')).toBe(false);
  });

  it('同页重复的原文：取离原起点最近的那一处', () => {
    const all = '甲乙丙丁戊己庚辛甲乙丙丁';
    /* 两处分别在 0 和 8；原起点在 8 时取第二处，在 3 时仍取第一处 */
    expect(findQuoteAt(all, '甲乙丙丁', 8)).toBe(8);
    expect(findQuoteAt(all, '甲乙丙丁', 0)).toBe(0);
    expect(findQuoteAt(all, '甲乙丙丁', 3)).toBe(0);
    expect(findQuoteAt(all, '不存在', 0)).toBe(-1);
    expect(findQuoteAt(all, '', 0)).toBe(-1);
  });
});

