/**
 * bz-reader · 划词工具条的布局偏好（data/toolbar-prefs.ts）
 *
 * 一条工具条上能出现的业务按钮只有这八颗（「识别」「删除」「色点」「⋯」
 * 是场景按钮，不参与自定义）。用户自己的顺序、每颗放哪儿、手机上露几颗，
 * 都收在这里。
 *
 * 桌面与手机为什么是两份：ReaderPrefs 本来就按平台分成 `prefsDesktop` /
 * `prefsMobile` 两槽（见 data/prefs.ts 的 pickPrefs），设置页和阅读页各取
 * 自己那份。所以这里只存一份布局，两端天然独立，不需要再套一层
 * `toolbarDesktop` / `toolbarMobile`。
 *
 * 为什么不写在 text-toolbar.ts：prefs.ts 要归一化它，text-toolbar.ts 要按
 * 它排序；放任何一边都会让另一边反向依赖界面。这个文件不 import 任何界面
 * 模块，测试不用装 DOM。
 */

/** 可自定义的业务动作（与 text-toolbar 的按钮表一一对应，测试对账） */
export type ToolbarActId =
  | 'idea'
  | 'quote'
  | 'review'
  | 'ai'
  | 'term'
  | 'passage'
  | 'bilink'
  | 'copy';

/**
 * 每颗按钮落在哪儿：
 *   · `bar`  占胶囊上的位置
 *   · `more` 不占位置，收进「⋯」，要用还能找到
 *   · `off`  彻底不出现（连「⋯」里也没有）
 */
export type ToolbarSlot = 'bar' | 'more' | 'off';

/**
 * 默认顺序 = 定稿顺序。
 *
 * 「想法」在最左（最常点）、「复习」紧跟书摘、「复制」在最后：与老版本
 * 逐字一致，老用户升级后看不出任何变化。
 *
 * 知识盒两颗也在这张表里——它们平时不出现，只在 bz 就绪时才渲染；
 * 但用户得能在设置里给它们排位置，所以顺序表必须包含。
 */
export const TOOLBAR_ACT_IDS: readonly ToolbarActId[] = [
  'idea',
  'quote',
  'review',
  'ai',
  'term',
  'passage',
  'bilink',
  'copy',
];

export const DEFAULT_TOOLBAR_ORDER: readonly ToolbarActId[] = [...TOOLBAR_ACT_IDS];

/** 手机端「条上最多几颗」的可选范围与默认值 */
export const MOBILE_MAX_BAR = { min: 1, max: 5, default: 3 } as const;

export interface ToolbarLayoutPrefs {
  /** 用户顺序（只含已知动作；每次归一化都会补齐缺项） */
  order: ToolbarActId[];
  /** 每颗的三态；缺省 = `bar`，所以默认是一张空表 */
  slots: Partial<Record<ToolbarActId, ToolbarSlot>>;
  /** 手机端胶囊上最多露几颗；桌面不读这一项 */
  maxBar: number;
}

function isAct(value: unknown): value is ToolbarActId {
  return typeof value === 'string' && (TOOLBAR_ACT_IDS as readonly string[]).includes(value);
}

/**
 * 一套默认布局，桌面与手机一致。
 *
 * 桌面不读 `maxBar`（窗口窄到放不下时，由布局层自己把知识盒两颗收进
 * 「⋯」）；手机默认三颗，与自定义功能上线前完全一样。
 */
export function defaultToolbarLayout(): ToolbarLayoutPrefs {
  return {
    order: [...DEFAULT_TOOLBAR_ORDER],
    slots: {},
    maxBar: MOBILE_MAX_BAR.default,
  };
}

/**
 * 归一化用户存下来的布局。
 *
 * 规矩和老数据迁移一致：
 *   · 没有这一项 / 不是对象 → 全套默认（升级后外观不变）；
 *   · 未知动作、重复动作丢掉；
 *   · 顺序表里缺的已知动作按默认顺序补在末尾——以后加新按钮，
 *     老用户的顺序不会把它挤掉；
 *   · 三态只认 `more` / `off`，`bar` 不落盘（缺省就是它）；
 *   · 手机颗数夹在 1–5，脏值回默认 3。
 */
export function normalizeToolbarLayout(raw: unknown): ToolbarLayoutPrefs {
  const base = defaultToolbarLayout();
  if (!raw || typeof raw !== 'object') return base;
  const p = raw as Partial<ToolbarLayoutPrefs>;

  const order: ToolbarActId[] = [];
  for (const item of Array.isArray(p.order) ? p.order : []) {
    if (isAct(item) && !order.includes(item)) order.push(item);
  }
  for (const act of DEFAULT_TOOLBAR_ORDER) {
    if (!order.includes(act)) order.push(act);
  }

  const slots: Partial<Record<ToolbarActId, ToolbarSlot>> = {};
  const rawSlots = p.slots && typeof p.slots === 'object' ? (p.slots as Record<string, unknown>) : {};
  for (const act of TOOLBAR_ACT_IDS) {
    const v = rawSlots[act];
    if (v === 'more' || v === 'off') slots[act] = v;
  }

  const n = Number(p.maxBar);
  const maxBar = Number.isFinite(n)
    ? Math.min(MOBILE_MAX_BAR.max, Math.max(MOBILE_MAX_BAR.min, Math.round(n)))
    : base.maxBar;

  return { order, slots, maxBar };
}
