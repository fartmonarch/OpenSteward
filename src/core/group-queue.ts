/**
 * 模块 A：GroupQueue（会话级串行 + 全局并发控制 + 指数退避重试）
 *
 * 设计目标（对标 OpenDot 14-group-queue）：
 * 1. 同一个 Session 内严格 FIFO 串行：防止用户连续发两条消息时，上下文读取与写入发生竞态乱序。
 * 2. 跨 Session 全局并发上限（maxConcurrency）：防止突发流量打爆上游 LLM API 限流或宿主机内存。
 * 3. 可重试错误的指数退避（Exponential Backoff）：应对上游 429/5xx 或网络抖动，且不阻塞其他 Session。
 * 4. 可观测快照（getSnapshot）：实时暴露活跃槽位与排队长度，支撑监控与压测验证。
 */

export interface GroupQueueOptions {
  /** 允许同时运行的独立 Session 上限（默认 4） */
  maxConcurrency?: number;
  /** 单个任务失败后的最大重试次数（默认 2，总计最多执行 3 次） */
  maxRetries?: number;
  /** 首次重试基础延迟毫秒数，后续按 2^attempt 指数增长（默认 300ms） */
  baseRetryDelayMs?: number;
  /** 判断某错误是否允许重试（默认所有错误都重试，可排除 4xx 参数错） */
  isRetryable?: (err: unknown) => boolean;
}

export interface GroupQueueSnapshot {
  maxConcurrency: number;
  activeCount: number;
  waitingSessionCount: number;
  totalQueuedTasks: number;
  activeSessions: string[];
}

interface QueuedTask<T = unknown> {
  taskId: string;
  sessionId: string;
  fn: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
  attempts: number;
}

export class GroupQueue {
  private readonly maxConcurrency: number;
  private readonly maxRetries: number;
  private readonly baseRetryDelayMs: number;
  private readonly isRetryable: (err: unknown) => boolean;

  /** 每个 sessionId 对应一个 FIFO 任务队列 */
  private readonly sessionQueues = new Map<string, QueuedTask[]>();
  /** 当前正在占用执行槽位的 sessionId 集合（保证同 Session 最多 1 个在跑） */
  private readonly activeSessions = new Set<string>();
  /** 等待获取全局并发槽位的 sessionId 队列（FIFO 公平调度） */
  private readonly waitingSessions: string[] = [];
  private readonly waitingSessionSet = new Set<string>();
  private taskSeq = 0;

  constructor(options: GroupQueueOptions = {}) {
    this.maxConcurrency = Math.max(1, options.maxConcurrency ?? 4);
    this.maxRetries = Math.max(0, options.maxRetries ?? 2);
    this.baseRetryDelayMs = Math.max(1, options.baseRetryDelayMs ?? 300);
    this.isRetryable = options.isRetryable ?? (() => true);
  }

  /**
   * 将任务提交到指定 Session 的串行队列中。
   * 返回的 Promise 会在该任务最终成功（含重试后成功）或耗尽重试后 resolve/reject。
   */
  enqueue<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const task: QueuedTask<T> = {
        taskId: `task-${++this.taskSeq}`,
        sessionId,
        fn,
        resolve,
        reject,
        attempts: 0,
      };

      let queue = this.sessionQueues.get(sessionId);
      if (!queue) {
        queue = [];
        this.sessionQueues.set(sessionId, queue);
      }
      queue.push(task as QueuedTask);

      this.scheduleSession(sessionId);
    });
  }

  /** 获取当前队列运行态快照（用于健康检查、控制台展示与压测断言） */
  getSnapshot(): GroupQueueSnapshot {
    let totalQueuedTasks = 0;
    for (const q of this.sessionQueues.values()) {
      totalQueuedTasks += q.length;
    }
    return {
      maxConcurrency: this.maxConcurrency,
      activeCount: this.activeSessions.size,
      waitingSessionCount: this.waitingSessions.length,
      totalQueuedTasks,
      activeSessions: [...this.activeSessions],
    };
  }

  private scheduleSession(sessionId: string): void {
    // 1. 若该 Session 已有任务在运行，直接返回（保证同会话严格串行）
    if (this.activeSessions.has(sessionId)) return;

    // 2. 若全局并发槽位未满，立即拉起该 Session 队头任务
    if (this.activeSessions.size < this.maxConcurrency) {
      this.startNextForSession(sessionId);
      return;
    }

    // 3. 全局并发已满，将该 Session 放入公平等待队列（去重）
    if (!this.waitingSessionSet.has(sessionId)) {
      this.waitingSessionSet.add(sessionId);
      this.waitingSessions.push(sessionId);
    }
  }

  private startNextForSession(sessionId: string): void {
    const queue = this.sessionQueues.get(sessionId);
    if (!queue || queue.length === 0) {
      this.sessionQueues.delete(sessionId);
      this.drainWaitingSessions();
      return;
    }

    const task = queue.shift()!;
    this.activeSessions.add(sessionId);

    void this.runTaskWithRetry(task).finally(() => {
      this.activeSessions.delete(sessionId);

      // 当前任务彻底结束后，检查该 Session 是否还有后续排队任务
      const remaining = this.sessionQueues.get(sessionId);
      if (remaining && remaining.length > 0) {
        // 如果有其他等待中的 Session，把当前 Session 放到等待队尾，防止单个长对话饿死其他会话
        if (this.waitingSessions.length > 0) {
          if (!this.waitingSessionSet.has(sessionId)) {
            this.waitingSessionSet.add(sessionId);
            this.waitingSessions.push(sessionId);
          }
          this.drainWaitingSessions();
        } else {
          this.startNextForSession(sessionId);
        }
      } else {
        this.sessionQueues.delete(sessionId);
        this.drainWaitingSessions();
      }
    });
  }

  private drainWaitingSessions(): void {
    while (
      this.activeSessions.size < this.maxConcurrency &&
      this.waitingSessions.length > 0
    ) {
      const nextSessionId = this.waitingSessions.shift()!;
      this.waitingSessionSet.delete(nextSessionId);
      if (!this.activeSessions.has(nextSessionId)) {
        this.startNextForSession(nextSessionId);
      }
    }
  }

  private async runTaskWithRetry(task: QueuedTask): Promise<void> {
    while (true) {
      try {
        const result = await task.fn();
        task.resolve(result);
        return;
      } catch (err) {
        task.attempts += 1;
        const canRetry =
          task.attempts <= this.maxRetries && this.isRetryable(err);
        if (!canRetry) {
          task.reject(err);
          return;
        }
        // 指数退避：base * 2^(attempts - 1)
        const delayMs = this.baseRetryDelayMs * 2 ** (task.attempts - 1);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
}
