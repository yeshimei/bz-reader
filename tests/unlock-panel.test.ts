import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * 解锁弹层里的群入口。
 *
 * 2026-11-03 起不对外发试用，弹层里那颗按钮只做一件事：把群号递出去。
 * 所以它必须**常驻可见**（不是试用期的奖励），文案里也不能出现「试用」——
 * 用户加进去却领不到码，比没有入口更难看。
 */

/* notify 走 Obsidian 的 Notice，node 里拿不到弹出来的那条；换成收集器 */
const notices = vi.hoisted(() => [] as string[]);
vi.mock('../src/core/notice', () => ({
  notify: (text: string) => void notices.push(text),
}));

/* entitlement() 读宿主存储；弹层只需要「现在是什么档位」这一个事实 */
vi.mock('../src/data/entitlement', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/entitlement')>();
  return {
    ...actual,
    entitlement: () => ({
      tier: 'free' as const,
      unlocked: false,
      trialLeft: 0,
      trialUsed: 0,
      exp: 0,
      license: '',
      trialVoid: false,
      installId: 'test',
      days: [],
    }),
  };
});

import { GROUP_ID, TRIAL_ACTIVE, planTotals } from '../src/data/entitlement';
import { setLocale, t } from '../src/i18n';
import { copyGroupId, groupButtonHtml } from '../src/shell/group';
import { overlayUnlock } from '../src/shell/overlay';

afterEach(() => {
  setLocale('zh');
  notices.length = 0;
  vi.unstubAllGlobals();
});

describe('解锁弹层 · 交流群入口', () => {
  it('免费版弹层里就有这颗按钮，印着群号', () => {
    const html = overlayUnlock();
    expect(html).toContain(GROUP_ID);
    expect(html).toContain('QQ');
  });

  it('群号后面写「进群领优惠」，但试用仍不由插件发放', () => {
    /* 2026-12-28：文案由「进群领试用」改为「进群领优惠」——码由管理员
       在群里给，不是插件自己会发的那套 7 天试用。TRIAL_ACTIVE 必须继续
       关着，否则两套试用会同时存在。 */
    expect(TRIAL_ACTIVE).toBe(false);
    expect(groupButtonHtml()).toContain('进群领优惠');
    expect(overlayUnlock()).toContain('进群领优惠');
  });

  it('按钮挂着设置页那条复制动作，不是单独的试用分支', () => {
    expect(groupButtonHtml()).toContain('data-act="copygroup"');
  });

  it('非简体中文不显示 QQ 群入口', () => {
    /* 2026-11-23 差异化：海外没有 QQ，繁体人群也不常用；群按钮整颗收掉，
       不再有「换语言后群号漂移」的问题——因为压根不渲染。 */
    setLocale('en');
    const html = overlayUnlock();
    expect(html).not.toContain(GROUP_ID);
    expect(html).not.toContain('QQ');
  });

  it('不再带输入框，也就不再挂 has-input', () => {
    /* 2026-11-12 删掉弹层里的激活码框：填码只在设置页。手机上的中上
       落位改由专门的遮罩类承担，不再借用「键盘避让」那一档。 */
    expect(overlayUnlock()).not.toMatch(/class="bzs-scrim[^"]*\bhas-input\b/);
    expect(overlayUnlock()).toMatch(/class="bzs-scrim[^"]*\bbzs-unlock-scrim\b/);
  });

  it('购买入口固定在页脚：正文对照表再长，也滚不走它', () => {
    const html = overlayUnlock();
    const footAt = html.indexOf('<div class="bzs-mfoot">');
    expect(footAt).toBeGreaterThan(-1);
    const body = html.slice(0, footAt);
    const foot = html.slice(footAt);
    expect(foot).toContain('bzs-unlock-buy');
    expect(foot).not.toContain('bzs-unlock-act');
    expect(body).not.toContain('bzs-unlock-buy');
  });
});

describe('解锁弹层 · 点按钮', () => {
  it('复制群号本身，提示去 QQ 搜索加群', async () => {
    const writes: string[] = [];
    vi.stubGlobal('navigator', {
      clipboard: { writeText: async (text: string) => void writes.push(text) },
    });

    await copyGroupId();

    expect(writes).toEqual([GROUP_ID]);
    expect(notices.join('')).toContain(GROUP_ID);
    expect(notices.join('')).not.toContain('试用');
  });
});

/**
 * 版式：照商品图（docs/images/plan-compare.png）那一版。
 *
 * 钉的是「图和弹层说的是同一件事」：
 *   · 表头两列都有副标，跟商店页的口径一致（免费不限时 / 一次买断永久）；
 *   · 底部合计与 `PLAN_TABLE` 同源——加一行就变，不是另一份手写数字；
 *   · 表头在表上面，滚到第 30 行时还看得见「哪列是哪版」（样式上钉住它）。
 */
describe('解锁弹层 · 商品图那版版式', () => {
  it('表头两列都带副标：基础版免费不限时、高级版一次买断永久', () => {
    const html = overlayUnlock();
    expect(html).toContain('bzs-plan-head');
    expect(html).toContain(t('unlock.col.base'));
    expect(html).toContain(t('unlock.col.base.sub'));
    expect(html).toContain(t('unlock.col.pro'));
    expect(html).toContain(t('unlock.col.pro.sub'));
  });

  it('表头排在表格上面，滚到表尾也知道哪列是哪版', () => {
    const html = overlayUnlock();
    const head = html.indexOf('bzs-plan-head');
    const first = html.indexOf('阅读');
    expect(head).toBeGreaterThan(-1);
    expect(first).toBeGreaterThan(-1);
    expect(head).toBeLessThan(first);
  });

  it('底部合计跟着表走，不是另一份写死的数字', () => {
    const html = overlayUnlock();
    const at = html.indexOf('bzs-plan-row is-total');
    expect(at).toBeGreaterThan(-1);
    /* 合计行里只有两个数字：基础版项数、高级版项数 */
    const nums = [...html.slice(at).matchAll(/<b>(\d+)<\/b>/g)].map((m) => Number(m[1]));
    const totals = planTotals();
    expect(nums.slice(0, 2)).toEqual([totals.free, totals.pro]);
    expect(html).toContain(t('unlock.total'));
    expect(html).toContain(t('unlock.unit'));
  });

  it('换语言后副标与合计一起换，不残留中文', () => {
    setLocale('en');
    const html = overlayUnlock();
    expect(html).toContain(t('unlock.col.base.sub'));
    expect(html).toContain(t('unlock.total'));
    expect(html).not.toContain('免费 · 不限时');
  });
});
