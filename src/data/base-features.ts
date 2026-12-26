/**
 * base 书暂不支持的功能清单（纯函数，供头部动作、侧栏与动作入口共用）。
 */
export const BASE_ONLY_ACTIONS = ['refresh'] as const;
export const BASE_HIDDEN_ACTIONS = [
  'thumb',
  'copy',
  'history',
  'export',
  'ocr',
  'para',
  'paraBook',
  'tts',
  'bookmap',
  'guide',
  'clipSave',
  'clipNote',
  'clipPanel',
  'clipSummary',
] as const;

export function isBaseOnlyAction(id: string): boolean {
  return (BASE_ONLY_ACTIONS as readonly string[]).includes(id);
}

export function isBaseHiddenAction(id: string): boolean {
  return (BASE_HIDDEN_ACTIONS as readonly string[]).includes(id);
}

export type BaseFeature = 'tts' | 'ai' | 'export' | 'stats';

/** 这些能力在 base 书 v1 中明确暂不支持。 */
export function baseSupportsFeature(_feature: BaseFeature): boolean {
  return false;
}

/**
 * 当前活动叶是 bz reader 阅读视图的 DOM 标记。
 * 只认 ReaderView 的 `.bzr-view-content`（StudyView 没有这个类），
 * 避免后台开着 base 书时误伤书架/设置页里的全局入口。
 */
export const BASE_ACTIVE_READER_SELECTOR = '.workspace-leaf.mod-active .bzr-view-content';

/** 在 base 书上下文里会命中并给出「暂不支持」提示的动作。 */
export function isBaseUnsupportedAction(act: string): boolean {
  let feature: BaseFeature | null = null;
  if (act === 'selai' || act === 'hlai' || act.startsWith('ai')) feature = 'ai';
  else if (
    act === 'selidea' ||
    act === 'selreview' ||
    act === 'selbilink' ||
    act === 'hlidea' ||
    act === 'hlreview'
  ) {
    feature = 'ai';
  } else if (act === 'bookmap' || act === 'guide') feature = 'ai';
  else if (act.startsWith('tts')) feature = 'tts';
  else if (act === 'export' || act === 'exportfile') feature = 'export';
  else if (act.startsWith('stats')) feature = 'stats';
  return feature !== null && !baseSupportsFeature(feature);
}
