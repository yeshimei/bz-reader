import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/* 分页器 vendor 的守卫：调试埋点 + 「跨页选择完全禁止」。
 *
 * 埋点是排查「划词时页面跳到固定位置」的唯一现场来源。2026-11-08 从四条
 * 细到十三条：位置写入（scrollTo）、翻页（pageTurn）、吸附（snap）、重排
 * （render）、换章（chapter）、原始选区（selRaw）、拖选（selDrag）、抬手
 * 判定（touchEnd）、原生滚动（scrollSel）、吸回（snapBack）——删掉任何
 * 一条，真机日志就会缺一段因果。2026-12-01 补第十五条：轻扫翻页
 * （swipeTurn），移动端「划几下才翻过去」全靠它和 touchEnd 的净位移对账。
 *
 * 同一天定稿：上游的「拖选越界自动翻页」整段删掉（真机日志里两次跳章都是
 * 它），粗指针拖选时把容器吸回整页（页面完全不动）。
 *
 * 2026-12-08 补 touchStart / touchCancel：拖手柄误翻页要能一眼看出
 * 「hadSel=true + 只有 snapBack、没有 pageTurn / swipeTurn」这条因果。
 *
 * 升级 foliate 或重装依赖把补丁冲掉时，这几条会先红。 */
const PAGINATOR = new URL('../node_modules/foliate-js/paginator.js', import.meta.url);
const src = readFileSync(PAGINATOR, 'utf8');

const KEYS = [
  'focusin',
  'anchor',
  'goTo',
  'afterScroll',
  'scrollTo',
  'pageTurn',
  'snap',
  'render',
  'chapter',
  'selRaw',
  'selDrag',
  'touchStart',
  'touchEnd',
  'touchCancel',
  'scrollSel',
  'snapBack',
  'snapGo',
  'turnPage',
  'swipeTurn',
];

describe('paginator 调试埋点', () => {
  it('十九条关键路径都接上了全局钩子', () => {
    for (const key of KEYS) {
      expect(src).toContain(`__bzrDbg?.('${key}'`);
    }
  });
});

describe('paginator 跨页行为', () => {
  it('贴边按住走完进度才翻页，且不重设原生 Selection', () => {
    expect(src).toContain('edge-hold')
    expect(src).toContain('#edgeHoldArm')
    /* 进度条 850ms 才走完；扩选每次变化都重来，没走完不翻 */
    expect(src).toContain('850ms linear')
    /* 翻页后手指没再动，不能靠同一次 selectionchange 连续翻 */
    expect(src).toContain('#edgeHoldCooldown')
    /* iframe 里的选区方向必须用选区自己的 document 判断 */
    expect(src).toContain('sel.anchorNode?.ownerDocument')
    /* 一碰 Selection，iOS/Android 的系统选区手柄就会丢 */
    expect(src).not.toContain('sel.setBaseAndExtent')
  });

  it('粗指针拖选把容器吸回上一次程序认定的页位置', () => {
    expect(src).toContain("(pointer: coarse)");
    expect(src).toContain('this.containerPosition = this.#goodPos');
    /* 吸回目标不能再用「最近的整页」：偏移过半页会吸到相邻页，等于翻页 */
    expect(src).not.toContain('const snapped = Math.round(pos / size) * size');
  });

  it('有选区时触摸移动不让浏览器滚容器', () => {
    const at = src.indexOf("globalThis.__bzrDbg?.('selDrag'");
    expect(at).toBeGreaterThan(0);
    /* preventDefault 必须紧挨着 selDrag 那一段之前（同一分支里） */
    expect(src.slice(Math.max(0, at - 400), at)).toContain('e.preventDefault()');
  });
});
