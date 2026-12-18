import { describe, expect, it } from 'vitest';
import { GroupQueue } from '../src/core/group-queue.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('GroupQueue (模块 A)', () => {
  it('同一 Session 内严格 FIFO 串行，绝不乱序', async () => {
    const queue = new GroupQueue({ maxConcurrency: 4 });
    const trace: string[] = [];

    const p1 = queue.enqueue('s1', async () => {
      trace.push('start-1');
      await sleep(30);
      trace.push('end-1');
      return 1;
    });
    const p2 = queue.enqueue('s1', async () => {
      trace.push('start-2');
      await sleep(10);
      trace.push('end-2');
      return 2;
    });
    const p3 = queue.enqueue('s1', async () => {
      trace.push('start-3');
      trace.push('end-3');
      return 3;
    });

    const results = await Promise.all([p1, p2, p3]);
    expect(results).toEqual([1, 2, 3]);
    expect(trace).toEqual([
      'start-1',
      'end-1',
      'start-2',
      'end-2',
      'start-3',
      'end-3',
    ]);
  });

  it('跨 Session 严格受 maxConcurrency 并发上限约束', async () => {
    const queue = new GroupQueue({ maxConcurrency: 2 });
    let running = 0;
    let maxObserved = 0;

    const tasks = ['s1', 's2', 's3', 's4', 's5'].map((sid) =>
      queue.enqueue(sid, async () => {
        running += 1;
        maxObserved = Math.max(maxObserved, running);
        await sleep(25);
        running -= 1;
        return sid;
      }),
    );

    const results = await Promise.all(tasks);
    expect(results).toEqual(['s1', 's2', 's3', 's4', 's5']);
    expect(maxObserved).toBe(2);
    expect(queue.getSnapshot().activeCount).toBe(0);
  });

  it('任务遇到瞬时异常时按指数退避重试直至成功', async () => {
    const queue = new GroupQueue({
      maxConcurrency: 2,
      maxRetries: 2,
      baseRetryDelayMs: 10,
    });
    let attempts = 0;

    const result = await queue.enqueue('s-retry', async () => {
      attempts += 1;
      if (attempts < 3) {
        throw new Error('upstream 429');
      }
      return 'recovered';
    });

    expect(attempts).toBe(3);
    expect(result).toBe('recovered');
  });

  it('不可重试错误（如 400 参数错）直接失败不浪费重试', async () => {
    const queue = new GroupQueue({
      maxRetries: 3,
      baseRetryDelayMs: 10,
      isRetryable: (err) => !(err instanceof Error && err.message.includes('400')),
    });
    let attempts = 0;

    await expect(
      queue.enqueue('s-400', async () => {
        attempts += 1;
        throw new Error('400 bad request');
      }),
    ).rejects.toThrow('400 bad request');

    expect(attempts).toBe(1);
  });
});
