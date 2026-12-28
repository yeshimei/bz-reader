// @vitest-environment jsdom
/**
 * OCR 分屏右栏划词 → PDF locator（2026-12-28，用户反馈①）。
 *
 * 右栏正文的字符顺序必须与左侧 PDF 透明文字层一致（同样按 orderOcrLines
 * 的行顺序拼起来），选区才能折成 `pdf/<页>/<起>-<止>`，进而走通落线、
 * 高亮回放与文字工具条全功能。
 */
import { describe, expect, it } from 'vitest';
import { splitSelectionLocator } from '../src/view/ocr-split';
import { encodePdfLocator } from '../src/engine/pdf/locator';

function bodyOf(lines: string[]): { body: HTMLElement; nodes: Text[] } {
  const body = document.createElement('div');
  body.className = 'bzr-ocr-page-body';
  const nodes: Text[] = [];
  for (const text of lines) {
    const div = document.createElement('div');
    div.className = 'bzr-ocr-line';
    const node = document.createTextNode(text);
    div.appendChild(node);
    body.appendChild(div);
    nodes.push(node);
  }
  return { body, nodes };
}

function rangeOf(
  startNode: Node,
  startOffset: number,
  endNode: Node,
  endOffset: number,
): Range {
  const range = document.createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  return range;
}

describe('OCR 分屏右栏划词定位', () => {
  it('跨行选区：字符偏移与 PDF 文字层对齐，文本按行带换行', () => {
    const { body, nodes } = bodyOf(['第一行文字', '第二行文字']);
    const loc = splitSelectionLocator(body, rangeOf(nodes[0], 1, nodes[1], 2), 3);
    expect(loc).not.toBeNull();
    expect(loc?.start).toBe(1);
    expect(loc?.end).toBe(7);
    expect(loc?.text).toBe('一行文字\n第二');
    expect(loc?.cfiRange).toBe(encodePdfLocator(3, 1, 7));
    expect(loc?.cfiRange).toBe('pdf/3/1-7');
  });

  it('行内选区：只取选中的几个字', () => {
    const { body, nodes } = bodyOf(['甲乙丙丁', '戊己庚辛']);
    const loc = splitSelectionLocator(body, rangeOf(nodes[1], 1, nodes[1], 3), 1);
    expect(loc?.text).toBe('己庚');
    expect(loc?.cfiRange).toBe('pdf/1/5-7');
  });

  it('整页一段（只有文本没有行位置）同样能折出 locator', () => {
    const body = document.createElement('div');
    const node = document.createTextNode('一段整页识别文字');
    body.appendChild(node);
    const loc = splitSelectionLocator(body, rangeOf(node, 2, node, 6), 2);
    expect(loc?.text).toBe('整页识别');
    expect(loc?.cfiRange).toBe('pdf/2/2-6');
  });

  it('空选区 / 空白选区 / 倒置范围都不落线', () => {
    const { body, nodes } = bodyOf(['   ', '乙']);
    expect(splitSelectionLocator(body, rangeOf(nodes[0], 1, nodes[0], 2), 1)).toBeNull();
    expect(splitSelectionLocator(body, rangeOf(nodes[1], 1, nodes[1], 1), 1)).toBeNull();
    expect(splitSelectionLocator(body, rangeOf(nodes[1], 1, nodes[0], 0), 1)).toBeNull();
  });
});