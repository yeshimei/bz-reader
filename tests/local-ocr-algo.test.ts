/* ============================================================
 * bz-reader · 内置 OCR 纯算法（tests/local-ocr-algo.test.ts）
 *
 * 不加载 ONNX 模型，只钉住算法前后处理的口径：
 *   · 检测输入尺寸 / 归一化 / 通道顺序；
 *   · 连通域 → 过滤碎点 → 同行合并 → DB 外扩；
 *   · CTC 贪心解码与字典末尾空格；
 *   · 引擎文件清单与 SHA-256 校验函数。
 * ============================================================ */
import { describe, expect, it } from 'vitest';
import { gzipSync } from 'node:zlib';
import {
  buildDetInput,
  buildRecInput,
  cleanDetBoxes,
  connectedBoxes,
  decodeCtc,
  detInputSize,
  mergeLineBoxes,
  parseDictionary,
  unclipBox,
} from '../src/engine/pdf/local-ocr';
import {
  gunzipBytes,
  LOCAL_OCR_FILES,
  OCR_MODELS_TGZ_URL,
  sha256Hex,
  tarEntries,
  UMI_OCR_BYTES,
} from '../src/data/local-ocr';

describe('detInputSize：检测输入尺寸', () => {
  it('长边超过 960 等比缩到 960 内，并各自向上取 32 的倍数', () => {
    const { w, h } = detInputSize(900, 1200);
    expect(Math.max(w, h)).toBeLessThanOrEqual(960);
    expect(w % 32).toBe(0);
    expect(h % 32).toBe(0);
    expect(h).toBe(960);
    expect(w).toBe(736);
  });

  it('小图不放大，只补齐到 32 的倍数', () => {
    expect(detInputSize(200, 100)).toEqual({ w: 224, h: 128 });
    expect(detInputSize(1, 1)).toEqual({ w: 32, h: 32 });
  });
});

describe('检测/识别输入张量', () => {
  it('检测输入是 CHW + BGR + ImageNet 归一化', () => {
    const rgba = new Uint8ClampedArray([255, 0, 0, 255]);
    const out = buildDetInput(rgba, 1, 1);
    expect(out).toHaveLength(3);
    /* 与已验证原型一致：BGR 通道按同一组 ImageNet 均值和方差归一化 */
    expect(out[0]).toBeCloseTo((0 - 0.485) / 0.229, 5);
    expect(out[1]).toBeCloseTo((0 - 0.456) / 0.224, 5);
    expect(out[2]).toBeCloseTo((1 - 0.406) / 0.225, 5);
  });

  it('识别输入是 CHW + BGR + [-1,1] 归一化', () => {
    const rgba = new Uint8ClampedArray([255, 0, 0, 255]);
    const out = buildRecInput(rgba, 1, 1);
    expect(out[0]).toBe(-1);
    expect(out[1]).toBe(-1);
    expect(out[2]).toBe(1);
  });
});

describe('检测后处理', () => {
  it('8 邻域连通域：高于阈值的像素收成一块，低值不收', () => {
    /* 5×5 图：左上 2×2 亮块，右下隔开一条暗带的两像素亮块（8 邻域不连） */
    const prob = new Array<number>(25).fill(0);
    for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1], [3, 3], [4, 3]] as const) {
      prob[y * 5 + x] = 0.8;
    }
    const boxes = connectedBoxes(prob, 5, 5, 0.5);
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toMatchObject({ x: 0, y: 0, w: 2, h: 2, count: 4 });
    expect(boxes[1]).toMatchObject({ x: 3, y: 3, w: 2, h: 1, count: 2 });
  });

  it('过滤碎点：少于 4 像素或宽/高为 1 的块不算字', () => {
    const boxes = [
      { x: 0, y: 0, w: 2, h: 2, count: 4 },
      { x: 5, y: 0, w: 3, h: 1, count: 3 },
      { x: 9, y: 0, w: 2, h: 2, count: 3 },
    ];
    expect(cleanDetBoxes(boxes)).toEqual([{ x: 0, y: 0, w: 2, h: 2 }]);
  });

  it('同行碎片合并：纵向重叠够、间距小就连起来；换行不合并', () => {
    const sameLine = mergeLineBoxes([
      { x: 0, y: 10, w: 20, h: 12 },
      { x: 24, y: 10, w: 16, h: 12 },
    ]);
    expect(sameLine).toHaveLength(1);
    expect(sameLine[0]).toEqual({ x: 0, y: 10, w: 40, h: 12 });

    const twoLines = mergeLineBoxes([
      { x: 0, y: 10, w: 20, h: 12 },
      { x: 0, y: 40, w: 20, h: 12 },
    ]);
    expect(twoLines).toHaveLength(2);
  });

  it('DB 外扩：按面积周长比往外放一圈，并夹在页内', () => {
    const box = { x: 100, y: 100, w: 100, h: 20 };
    const out = unclipBox(box, 500, 500, 1.5);
    /* distance = 100*20*1.5 / (2*(100+20)) = 12.5 */
    expect(out).toEqual({ x: 87, y: 87, w: 126, h: 46 });
    const edge = unclipBox({ x: 0, y: 0, w: 10, h: 10 }, 10, 10, 1.5);
    expect(edge.x).toBe(0);
    expect(edge.y).toBe(0);
    expect(edge.x + edge.w).toBeLessThanOrEqual(10);
    expect(edge.y + edge.h).toBeLessThanOrEqual(10);
  });
});

describe('CTC 解码与字典', () => {
  const dict = parseDictionary('a\nb\n');

  it('字典去掉末尾空行并补一个空格字符', () => {
    expect(parseDictionary('a\nb\n')).toEqual(['a', 'b', ' ']);
    expect(parseDictionary('a\r\nb')).toEqual(['a', 'b', ' ']);
  });

  it('贪心解码：跳过 blank、压掉重复、下标从 1 对应字典 0', () => {
    /* T=5, C=4（blank + a + b + 空格） */
    const data = [
      0.0, 0.9, 0.1, 0.0, // a
      0.0, 0.8, 0.2, 0.0, // a（连续重复，只出一次）
      0.9, 0.0, 0.1, 0.0, // blank 分隔
      0.0, 0.1, 0.8, 0.1, // b
      0.0, 0.0, 0.1, 0.9, // 空格（字典第三项）
    ];
    const out = decodeCtc(data, [1, 5, 4], dict);
    expect(out.text).toBe('ab ');
    expect(out.confidence).toBeCloseTo((0.9 + 0.8 + 0.9) / 3, 5);
  });

  it('置信度按输出字符取平均，blank 不计入', () => {
    const data = [
      0.1, 0.2, 0.0, 0.0, // a（置信度 0.2）
      0.9, 0.1, 0.0, 0.0, // blank
    ];
    const out = decodeCtc(data, [1, 2, 4], dict);
    expect(out.text).toBe('a');
    expect(out.confidence).toBeCloseTo(0.2, 5);
    expect(decodeCtc([], [1, 0, 4], dict).confidence).toBe(0);
  });
});

describe('内置 OCR 文件清单', () => {
  it('四个文件都带字节数与 SHA-256；Umi-OCR 记录大小约 99 MB', () => {
    expect(LOCAL_OCR_FILES.map((f) => f.name)).toEqual([
      'ort-wasm-simd.wasm',
      'ch_PP-OCRv4_det_infer.onnx',
      'ch_PP-OCRv4_rec_infer.onnx',
      'ppocr_keys_v1.txt',
    ]);
    for (const f of LOCAL_OCR_FILES) {
      expect(f.bytes).toBeGreaterThan(0);
      expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(UMI_OCR_BYTES).toBeGreaterThan(90_000_000);
  });

  it('每个文件都配国内可用的多个下载源：模型文件优先走 npmmirror 整包', () => {
    for (const f of LOCAL_OCR_FILES) {
      expect(f.urls.length, f.name).toBeGreaterThanOrEqual(3);
      expect(f.urls[0], f.name).toMatch(/^https:\/\/(registry\.npmmirror\.com|cdn\.jsdmirror\.com)\//);
      expect(f.urls.some((u) => u.includes('unpkg.com')), f.name).toBe(true);
      expect(f.urls.some((u) => u.includes('jsdelivr.net')), f.name).toBe(true);
      for (const u of f.urls) expect(u.endsWith(`/${f.name}`), u).toBe(true);
    }
    const [wasm, ...models] = LOCAL_OCR_FILES;
    expect(wasm.urls[0]).toContain('registry.npmmirror.com');
    expect(wasm.archivePath).toBeUndefined();
    for (const f of models) expect(f.archivePath, f.name).toBe(`package/assets/${f.name}`);
    expect(OCR_MODELS_TGZ_URL).toBe('https://registry.npmmirror.com/@gutenye/ocr-models/-/ocr-models-1.4.2.tgz');
  });

  it('整包 tgz 解压后按 ustar 头取出模型文件，目录项与 pax 头跳过', async () => {
    const enc = new TextEncoder();
    const block = (name: string, data: Uint8Array, type: number): Uint8Array => {
      const out = new Uint8Array(512 + Math.ceil(data.length / 512) * 512);
      out.set(enc.encode(name).subarray(0, 100), 0);
      out.set(enc.encode(data.length.toString(8).padStart(11, '0') + '\0'), 124);
      out[156] = type;
      out.set(data, 512);
      return out;
    };
    const parts = [
      block('package/', new Uint8Array(0), 53),
      block('pax_global_header', enc.encode('x'.repeat(20)), 103),
      block('package/assets/ppocr_keys_v1.txt', enc.encode('a\nb\n'), 48),
      new Uint8Array(1024),
    ];
    const tar = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      tar.set(p, at);
      at += p.length;
    }
    const entries = tarEntries(tar);
    expect([...entries.keys()]).toEqual(['package/assets/ppocr_keys_v1.txt']);
    expect(new TextDecoder().decode(entries.get('package/assets/ppocr_keys_v1.txt'))).toBe('a\nb\n');
    /* 真实 gzip 链路也走一遍：DecompressionStream 解出来的仍是同一份 tar */
    const gz = new Uint8Array(gzipSync(Buffer.from(tar)));
    expect([...(await gunzipBytes(gz)).slice(0, 16)]).toEqual([...tar.slice(0, 16)]);
  });

  it('sha256Hex 输出小写十六进制', async () => {
    const bytes = new TextEncoder().encode('abc');
    expect(await sha256Hex(bytes)).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});