/**
 * 写想法：**一条输入框 + 一颗发送键**（S10 定稿）。
 *
 * 照原型 showcase-read.html 的「输入条」：衬线正文大小的输入区、右下角
 * 一枚铜色发送，外面没有标题、没有取消——取消这件事交给「关闭前的二次确认」
 * （见 reader-cards.ts 的 ideaConfirmHtml），因为取消在打字之前毫无意义，
 * 在打字之后又太容易误点。
 *
 * 已有想法直接预填，所以再点一次「写想法」就是修改。
 *
 * 单独成模块是为了能被 node 里的单测直接调用（overlay.ts 拖进 foliate 的
 * DOM 依赖，测试环境 import 就炸）。
 */

import { esc } from './render/html';

export interface IdeaSheetInput {
  /** 已有想法（编辑场景）；会原样放进输入框 */
  value?: string;
  markId: string;
  bookId: string;
  /** 字数上限，默认 2000 */
  max?: number;
}

/**
 * 输入框里该显示什么。
 *
 * `draft === null` 表示用户还没动过输入框，显示书里存的那条想法；
 * 一旦动过（哪怕是清空），就以草稿为准——否则把旧想法删掉再点别处，
 * 重绘一次它又长回来了。
 */
export function ideaValue(draft: string | null | undefined, saved: string | undefined): string {
  return draft ?? saved ?? '';
}

/** 纸飞机：点一下就存，不叫「保存」也不叫「确定」。
    AI 浮框的发送键也用这一枚（同一件事长同一个样子）。 */
export const SEND_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12l16-7-7 16-2-7z"/></svg>';

/**
 * 唯一的输入框 + 发送键。
 *
 * 输入框 rows=3：一句话的想法也不至于挤成一条缝，写三条、分行对照时能
 * 一眼看见自己写了什么。内容再长就跟着长（shell/idea-grow.ts 按内容
 * 撑高），长到上限（样式表里的 max-height）就让框自己滚。
 */
export function ideaSheetBodyHtml(input: IdeaSheetInput): string {
  const max = input.max ?? 2000;
  /* 补全面板随卡片一起渲染、默认藏着：输入 `#` 时由 overlay 就地填候选。
     面板本身会被 overlay 挪到浮层根、按光标坐标摆位（2026-12-09）：贴在
     光标旁边，候选多就在面板里滚，不再撑高卡片。

     输入框下面那层 `bzs-ta-mirror` 是量光标用的镜像：同一套字体 / 行高 /
     折行，overlay 往里面填「光标之前的那段字 + 一个零宽标记」，标记落在
     哪就把候选面板摆到哪。它不显示、不接事件，只负责排版。 */
  return `<div class="bzs-idea-card"><div class="row">
    <div class="ta-wrap">
      <textarea class="txt" data-role="idea" maxlength="${max}" rows="3" placeholder="写点什么…">${esc(
        input.value ?? '',
      )}</textarea>
      <div class="bzs-ta-mirror" data-role="tamirror" aria-hidden="true"></div>
    </div>
    <button class="send" data-act="ideasave" data-id="${esc(input.markId)}" data-book="${esc(
      input.bookId,
    )}"><span class="bzs-sr-only">保存想法</span><span class="bzs-sr-only">保存</span>${SEND_ICON}</button>
  </div><div class="bzs-tagmenu" data-role="tagmenu" hidden></div></div>`;
}

/** 整卡（测试与预览用；真实渲染由 overlay.ts 套壳） */
export function ideaSheetHtml(input: IdeaSheetInput): string {
  return ideaSheetBodyHtml(input);
}
