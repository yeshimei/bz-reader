import { describe, expect, it, vi } from 'vitest';
import { PdfTimeoutError, withTimeout } from '../src/engine/pdf/render-guard';

describe('pdf 渲染超时', () => {
  it('按时完成时原样返回', async () => {
    await expect(withTimeout(Promise.resolve(42), 1000)).resolves.toBe(42);
  });

  it('超时会 reject 并回调取消', async () => {
    vi.useFakeTimers();
    try {
      let cancelled = false;
      const pending = new Promise<never>(() => undefined);
      const task = withTimeout(pending, 1000, () => {
        cancelled = true;
      });
      const assertion = expect(task).rejects.toBeInstanceOf(PdfTimeoutError);
      await vi.advanceTimersByTimeAsync(1001);
      await assertion;
      expect(cancelled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('失败原因不是 Error 时包成 Error 再抛', async () => {
    const err = await withTimeout(Promise.reject('plain reason'), 1000).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe('plain reason');
  });

  it('先失败时不再被计时器追着 reject', async () => {
    vi.useFakeTimers();
    try {
      let cancelled = false;
      const task = withTimeout(Promise.reject(new Error('boom')), 1000, () => {
        cancelled = true;
      });
      await expect(task).rejects.toThrow('boom');
      await vi.advanceTimersByTimeAsync(2000);
      expect(cancelled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
