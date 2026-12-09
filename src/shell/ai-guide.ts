/* ============================================================
 * bz-reader · AI 未配置的引导窗（src/shell/ai-guide.ts）
 *
 * 2026-11-19 用户口径：AI 相关功能在「自己没配 + 共享也没借到」时不能只是
 * 一句灰字提示，要给一个能点的出口——点了直接落到设置页的「AI 助手」组。
 *
 * 为什么统一成一个窗：加入复习的三个入口（文字工具栏 / 书右键 / 侧栏）
 * 原来各弹一句 `review.needAI`，用户看完还是不知道去哪儿填。文案与出口
 * 只写一份，改口径时不用满仓库找。
 * ============================================================ */
import { uiModal } from '../core/ui/modal';
import { confirmHtml } from '../core/ui/confirm';
import { notify } from '../core/notice';
import { t } from '../i18n';
import { FOLD_OPEN } from './render/settings';
import { getShellSource } from './source';

/** 当前开着的那一层（单例）：连点两次不该叠两层一模一样的窗 */
let current: (() => void) | null = null;

/**
 * 弹窗正文（纯函数，测试直接断言）。
 *
 * 两段话分工：第一段说「现在为什么用不了」，第二段给「填在哪儿 / 也可以
 * 借用对方」。共享开关那一句必须写出来——不然用户会以为两个插件要各填一遍。
 */
export function aiGuideHtml(): string {
  return confirmHtml({
    kicker: t('review.aiGuide.kicker'),
    title: t('review.aiGuide.title'),
    lead: t('review.aiGuide.body'),
    steps: [
      { title: t('review.aiGuide.step1'), desc: t('review.aiGuide.step1Desc') },
      { title: t('review.aiGuide.step2'), desc: t('review.aiGuide.step2Desc') },
      { title: t('review.aiGuide.step3'), desc: t('review.aiGuide.step3Desc') },
    ],
    notes: [t('review.aiGuide.hint')],
    actions: [
      { role: 'aiguide-later', label: t('review.aiGuide.later') },
      { role: 'aiguide-settings', label: t('review.aiGuide.go'), kind: 'primary' },
    ],
  });
}

/**
 * 组头在滚动区里的目标 scrollTop。
 *
 * 单独抽出来是为了能测：`scrollIntoView` 那套在真机上会连外层
 * `.bzs-shell` 一起滚（overflow:hidden 但可编程滚动），整页被顶上去，
 * 底部留一大片空白。这里只算设置页自己滚动区的落点。
 */
export function settingsGroupScrollTop(
  groupTop: number,
  scrollerTop: number,
  scrollTop: number,
  pad = 8,
): number {
  return Math.max(0, groupTop - scrollerTop + scrollTop - pad);
}

/**
 * 打开设置页并滚到「AI 助手」组。
 *
 * 设置页是异步渲染的（书架视图要先建出来才有 DOM），所以这里按 100ms
 * 重试几次；找不到就停——总比一直轮询好。
 */
export function openReaderAiSettings(tries = 12): void {
  const src = getShellSource();
  if (!src) {
    notify(t('review.aiGuide.noShell'), 'error');
    return;
  }
  src.openStudy('settings');
  const seek = (left: number): void => {
    const el = document.querySelector<HTMLElement>('#bz-set-ai');
    if (el) {
      /* 设置页的组默认全收起：只滚到组头，用户还得再点一下才看得到
         服务商与密钥。这里顺手展开，才算「落到 AI 组」（2026-12-05）。 */
      const opening = !el.classList.contains('is-open');
      if (opening) {
        el.classList.add('is-open');
        el.querySelector('.bzs-foldhead')?.setAttribute('aria-expanded', 'true');
        FOLD_OPEN.add('ai');
      }
      /* 2026-12-05 真机：原先用 scrollIntoView，它会把外层 .bzs-shell
         也滚起来（overflow:hidden 不代表不能滚），整页被顶上去，AI 组
         下面只剩一大片白。只滚设置页自己的滚动区，并把外壳复位。 */
      const toGroup = (): void => {
        const shell = el.closest<HTMLElement>('.bzs-shell');
        if (shell) shell.scrollTop = 0;
        const scroller = el.closest<HTMLElement>('.bzs-stubody');
        if (!scroller) {
          el.scrollIntoView({ block: 'start', behavior: 'smooth' });
          return;
        }
        scroller.scrollTo({
          top: settingsGroupScrollTop(
            el.getBoundingClientRect().top,
            scroller.getBoundingClientRect().top,
            scroller.scrollTop,
          ),
          behavior: 'smooth',
        });
      };
      /* 折叠组是 220ms 的 grid 过渡：刚展开时量高度还是收起的 56px，
         滚动会被夹到旧的最大值，等过渡完再落点。 */
      if (opening) window.setTimeout(toGroup, 240);
      else toGroup();
      return;
    }
    if (left <= 0) return;
    window.setTimeout(() => seek(left - 1), 100);
  };
  window.setTimeout(() => seek(tries), 80);
}

/** 打开引导窗，返回关闭函数（单例） */
export function openAiGuide(): () => void {
  current?.();
  const modal = uiModal({
    content: aiGuideHtml(),
    className: 'bzs-aiguide-dialog',
    head: false,
    maxWidth: 520,
  });

  const close = (): void => {
    if (current === close) current = null;
    modal.close();
  };
  current = close;

  modal.popup.addEventListener('click', (e) => {
    const hit = (e.target as HTMLElement | null)?.closest?.('[data-role]') as HTMLElement | null;
    const role = hit?.dataset?.role;
    if (role !== 'aiguide-settings' && role !== 'aiguide-later') return;
    close();
    if (role === 'aiguide-settings') openReaderAiSettings();
  });

  return close;
}
