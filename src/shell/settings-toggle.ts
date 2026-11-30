/**
 * 设置页开关：一行数据的翻转规则。
 *
 * 抽出来是为了能被单测覆盖——`shell/actions.ts` 会拖进整个壳层，
 * node 里 import 不动。翻完之后必须重绘，否则开关的 on 态要等下次进入
 * 设置页才刷新（这正是用户报过的「点了不实时显示」）。
 */
export interface ToggleState {
  exportComments: boolean;
  /** 调试日志（数据组）：默认关，开了才往 debug.json 写事件 */
  debugLog: boolean;
  /** 剪藏本（bz 组）：书架多一本跟着剪藏更新的书，内容实时读 bz 剪藏本，默认关 */
  clipBook: boolean;
  /** 书架内显示复习（界面组）：装了支持嵌入的 Review 才显示，默认关 */
  embedReview: boolean;
  /** 剧透门（AI 组）：全书问答只答到当前阅读位置，默认关 */
  aiSpoiler: boolean;
  /** 全书问答带上知识库的笔记（bz 组）：默认开 */
  aiKbShare: boolean;
  /** 划线与想法同步进知识库（bz 组）：默认开 */
  kbSync: boolean;
}

/** 返回翻转后的补丁；未知 key 返回 null（不重绘、不写盘） */
export function flipSetting(current: ToggleState, key: string): Partial<ToggleState> | null {
  switch (key) {
    case 'exportComments':
      return { exportComments: !current.exportComments };
    case 'debugLog':
      return { debugLog: !current.debugLog };
    case 'clipBook':
      return { clipBook: !current.clipBook };
    case 'embedReview':
      return { embedReview: !current.embedReview };
    case 'aiSpoiler':
      return { aiSpoiler: !current.aiSpoiler };
    /* 2026-11-30 补回知识库的两颗开关（上面注释里撤掉的是「连不连」那颗，
       现在拆成「提问带不带笔记」和「划线想法写不写进去」两件事） */
    case 'aiKbShare':
      return { aiKbShare: !current.aiKbShare };
    case 'kbSync':
      return { kbSync: !current.kbSync };
    default:
      return null;
  }
}
