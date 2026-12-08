import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/* 移动端滑动翻页补丁的守卫（2026-12-01）。
 *
 * 用户反馈：某些书（短章节，如《血与蜜之地》）左滑右滑要划好几次才成功。
 * 真机日志与模拟复现出两条：
 *   1. 换章定位会在正文里留一个**折叠的**插入点（Caret）。手指一拖，浏览器
 *      先把它当拖选起点，选区拉长后 scroll 吸回逻辑把每帧位移拉回原位；
 *      再滑时又因为「有选区」被整段跳过。
 *   2. 上游只认「页中心过半 + 抬手速度」，慢速轻扫要拖过半屏才翻。
 *
 * 修法：按下与滑动时清掉折叠插入点；抬手时净横向位移够一段就直接翻页；
 * 吸附动画按抬手速度定长（`animated` 由「翻页动画」设置项控制，默认关）。
 *
 * 升级 foliate 或重装依赖冲掉补丁时，这里先红。
 *
 * 2026-12-08 真机回归：拖选区手柄会翻到下一页。原因是上面的「手势期间不吸回」
 * 把系统 scrollIntoView 也放行了；手柄拖动只来 touchstart、不来 touchmove。
 * 现在 scroll 吸回不再看手势状态，抬手 / touchcancel 再补一次。
 */
const PAGINATOR = new URL('../node_modules/foliate-js/paginator.js', import.meta.url);
const src = readFileSync(PAGINATOR, 'utf8');
const HOST = new URL('../src/engine/host.ts', import.meta.url);
const host = readFileSync(HOST, 'utf8');

/** 截取一个方法体（从签名到下一个同缩进的 `}`） */
function methodBody(name: string): string {
  const at = src.indexOf(name);
  expect(at, `paginator.js 里应有 ${name}`).toBeGreaterThan(-1);
  return src.slice(at, at + 6000);
}

describe('滑动起手：清掉折叠插入点', () => {
  it('touchstart 里清折叠选区，非折叠不碰', () => {
    const body = methodBody('#onTouchStart(e)');
    expect(body).toContain('sel?.rangeCount > 0 && sel.isCollapsed');
    expect(body).toContain('sel.removeAllRanges()');
  });

  it('touchmove 的折叠分支也兜底清一次', () => {
    const body = methodBody('#onTouchMove(e)');
    const fold = body.indexOf('if (!selection.isCollapsed)');
    expect(fold).toBeGreaterThan(-1);
    /* 非折叠分支先 return，后面才是折叠分支的清理 */
    const after = body.slice(fold);
    expect(after).toContain('return');
    expect(after).toContain('selection.removeAllRanges()');
  });

  it('有非折叠选区时仍然不接管手势', () => {
    const body = methodBody('#onTouchMove(e)');
    const fold = body.indexOf('if (!selection.isCollapsed)');
    const branch = body.slice(fold, fold + 900);
    expect(branch).toContain('e.preventDefault()');
    expect(branch).toContain("__bzrDbg?.('selDrag'");
  });
});

describe('抬手：轻扫翻页', () => {
  it('净横向位移够一段就翻页，不再只靠过半页', () => {
    const body = methodBody('#onTouchEnd()');
    expect(body).toContain('swipeMin');
    expect(body).toContain('size * 0.15');
    expect(body).toContain('lightSwipe');
    expect(body).toContain('this.#swipeTo(');
  });

  it('目标页按起手页算，不会拖过半页再轻扫就翻两页', () => {
    const start = methodBody('#onTouchStart(e)');
    expect(start).toContain('page: this.page');
    const end = methodBody('#onTouchEnd()');
    expect(end).toContain('const startPage =');
    expect(end).toContain('Math.max(startPage + 1, natural)');
    expect(end).toContain('Math.min(startPage - 1, natural)');
  });

  it('没有达到轻扫阈值时只按过半页吸附，不再按速度外推', () => {
    expect(src).toContain('this.snap(0, 0)');
    expect(src).not.toContain('this.snap(rawVx, rawVy)');
  });

  it('非折叠选区在抬手时直接放弃翻页，但先把位置吸回', () => {
    const body = methodBody('#onTouchEnd()');
    const guard = body.indexOf('state?.hadSel');
    expect(guard).toBeGreaterThan(-1);
    expect(body.slice(guard, guard + 160)).toContain('return');
    /* 吸回必须在 hadSel 早退之前：拖手柄时系统把容器推走，抬手要拉回来 */
    expect(body.indexOf("this.#snapBackToPage('touch-end')")).toBeLessThan(guard);
  });

  it('竖排与从右往左的书方向不乱', () => {
    const body = methodBody('#onTouchEnd()');
    expect(body).toContain('this.#vertical ? netY : netX');
    expect(body).toContain('this.#rtl ? along < 0 : along > 0');
  });

  it('斜着划也按横向算（0.8 容忍）', () => {
    const body = methodBody('#onTouchMove(e)');
    expect(body).toContain('Math.abs(dy) * 0.8');
  });
});

describe('拖选吸回：有选区时绝不让路', () => {
  it('scroll 吸回不再因为手势状态跳过', () => {
    /* 2026-12-08：拖选区手柄时页面收不到 touchmove，但会收到 touchstart。
       以前 scroll 监听里的 `if (this.#touchState) return` 会把吸回整段跳过，
       浏览器 scrollIntoView 推走一页后就没人拉回来——真机表现是拖手柄翻页。 */
    expect(src).toContain("addEventListener('scroll', () => this.#snapBackToPage('scroll'))");
    const body = methodBody('#snapBackToPage(why)');
    expect(body).not.toContain('if (this.#touchState) return');
    expect(body).toContain('this.#goodPos');
    expect(body).toContain('this.containerPosition = this.#goodPos');
  });

  it('抬手早退与正常路径都补一次吸回', () => {
    const body = methodBody('#onTouchEnd()');
    const hits = body.split("#snapBackToPage('touch-end')").length - 1;
    expect(hits).toBe(2);
  });

  it('touchcancel 也清状态并吸回，避免状态卡死', () => {
    const body = methodBody('#onTouchCancel()');
    expect(body).toContain('this.#touchState = null');
    expect(body).toContain("#snapBackToPage('touch-cancel')");
  });

  it('没有起手状态的迟到 touchmove 不会抛异常', () => {
    const body = methodBody('#onTouchMove(e)');
    expect(body).toContain('if (!state || state.pinched) return');
  });

  it('抬手后清掉手势状态', () => {
    const body = methodBody('#onTouchEnd()');
    expect(body).toContain('this.#touchState = null');
  });
});

describe('吸附动画', () => {
  it('时长按抬手速度分三档', () => {
    const body = methodBody('#onTouchEnd()');
    expect(body).toContain('speed > 0.6 ? 160 : speed > 0.25 ? 220 : 280');
  });

  it('只有 snap 与显式传入时用动态时长，其余保持 300ms', () => {
    expect(src).toContain("duration ?? (reason === 'snap' ? this.#snapDuration : 300)");
    expect(src).toContain("await this.#scrollToPage(clamped, 'page', true, this.#snapDuration)");
  });

  it('animated 由翻页动画开关控制（默认关，墨水屏强制关）', () => {
    expect(host).toContain("if (eff.pageAnimation && !eff.eink) pag.setAttribute?.('animated', '')");
    expect(host).toContain("pag.removeAttribute?.('animated')");
  });
});

describe('调试埋点', () => {
  it('抬手日志带上净位移', () => {
    expect(src).toContain('netX: Math.round(state?.netX ?? 0)');
    expect(src).toContain('netY: Math.round(state?.netY ?? 0)');
  });

  it('轻扫翻页单独记一条', () => {
    expect(src).toContain("__bzrDbg?.('swipeTurn'");
  });
});
