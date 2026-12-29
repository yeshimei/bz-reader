import { describe, expect, it } from 'vitest';
import { djb2Hash } from '../src/core/hash';

/**
 * djb2 哈希（src/core/hash.ts）：原先散落在离线包、TTS 引擎、书库、语音
 * 缓存、剪藏本、封面色六处的同一份循环，收成唯一实现。
 *
 * 旧缓存键、目录指纹、封面色都拿它当 key：算法与输出必须逐位保持不变，
 * 改了哈希值会把已有缓存、目录与配色全部打散。
 */
describe('djb2Hash', () => {
  it('空串退到种子值 5381', () => {
    expect(djb2Hash('')).toBe(5381);
  });

  it('与旧 djb2 实现逐位一致（base36 指纹不变）', () => {
    const cases: Array<[string, number, string]> = [
      ['a', 177670, '3t3a'],
      ['ab', 5863208, '3ho2w'],
      ['你好', 6553378, '3wgma'],
      ['他推开门。', 3538161293, '1mij2q5'],
      ['三体2：黑暗森林', 3699069146, '1p6bw0q'],
    ];
    for (const [s, num, b36] of cases) {
      expect(djb2Hash(s)).toBe(num);
      expect(djb2Hash(s).toString(36)).toBe(b36);
    }
  });

  it('返回无符号 32 位整数，不会出现负数', () => {
    const h = djb2Hash('他推开门。');
    expect(Number.isSafeInteger(h)).toBe(true);
    expect(h >>> 0).toBe(h);
  });
});
