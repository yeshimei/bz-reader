/* ============================================================
 * bz-reader · PDF 渲染超时（engine/pdf/render-guard.ts）
 *
 * 坏 PDF（尤其是 JBIG2 图）会让 `RenderTask.promise` 永远不 resolve。
 * 视图层的渲染槽位是有限的：两页卡住，整本书就不再往下画。
 *
 * 这里只兜「promise 卡住」；pdf.js 在主线程里同步死循环时计时器也跑不了，
 * 那种情况要靠 Worker 隔离，不在这一层解决。
 * ============================================================ */

import { t } from '../../i18n';

export class PdfTimeoutError extends Error {
  constructor(ms: number) {
    super(t('pdf.err.timeout'));
    this.name = 'PdfTimeoutError';
    this.timeoutMs = Math.max(0, Math.round(ms));
  }

  readonly timeoutMs: number;
}

/**
 * 给渲染任务套一个上限。超时会先回调 `onTimeout`（调用方用来 cancel
 * RenderTask），再以 `PdfTimeoutError` reject。
 *
 * 计时器在任务先完成/先失败时清掉，避免之后又 reject 一次。
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, onTimeout?: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        onTimeout?.();
      } catch {
        /* cancel 已完成的任务会抛，忽略 */
      }
      reject(new PdfTimeoutError(ms));
    }, Math.max(0, ms));
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        /* 只把 Error 原样传出；别的原因包一层，保证 rejection 永远是 Error */
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}
