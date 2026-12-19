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

/** 队列当前运行态快照（用于健康检查、监控面板与单元测试断言） */
export interface GroupQueueSnapshot {
  /** 全局最大并发 Session 数 */
  maxConcurrency: number;
  /** 当前正在占用执行槽位的 Session 数量 */
  activeCount: number;
  /** 当前在门外等位的 Session 数量 */
  waitingSessionCount: number;
  /** 所有 Session 队列中尚未执行完的任务总数 */
  totalQueuedTasks: number;
  /** 当前正在运行中的 sessionId 列表 */
  activeSessions: string[];
}

/** 队列中单个待执行任务的内部封装 */
interface QueuedTask<T = unknown> {
  /** 递增任务序号（用于日志或追踪） */
  taskId: string;
  /** 所属对话 Session ID */
  sessionId: string;
  /** 实际要执行的异步任务函数 */
  fn: () => Promise<T>;
  /** 任务最终成功时回调给外部 enqueue() 的 Promise */
  resolve: (value: T) => void;
  /** 重试耗尽或不可重试失败时回调给外部 enqueue() 的 Promise */
  reject: (reason: unknown) => void;
  /** 已失败重试的次数（初始为 0） */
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
  /** 与 waitingSessions 同步的去重集合，防止同一 Session 被重复加入等位队列 */
  private readonly waitingSessionSet = new Set<string>();
  /** 自增任务序列号生成器 */
  private taskSeq = 0;

  constructor(options: GroupQueueOptions = {}) {
    // 对边界值做兜底保护：并发至少为 1，重试至少为 0，退避延迟至少 1ms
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

  /**
   * 调度入口：决定指定 Session 是立即上岗、继续在原队列等，还是进入全局等位区
   */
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

  /**
   * 从指定 Session 的队列头部取出下一个任务并占住一个全局并发槽位
   */
  private startNextForSession(sessionId: string): void {
    const queue = this.sessionQueues.get(sessionId);
    // 队列已空则清理 Map 条目，并尝试唤醒等位区里的其他 Session
    if (!queue || queue.length === 0) {
      this.sessionQueues.delete(sessionId);
      this.drainWaitingSessions();
      return;
    }

    // 严格 FIFO：从队头取出最早入队的任务，并标记该 Session 进入运行中状态
    const task = queue.shift()!;
    this.activeSessions.add(sessionId);

    void this.runTaskWithRetry(task).finally(() => {
      // 无论成功还是彻底失败，先释放当前 Session 占用的并发槽位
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
          // 门外没有其他等位会话时，直接继续跑自己的下一条
          this.startNextForSession(sessionId);
        }
      } else {
        // 该 Session 已无待办任务，清理空队列并唤醒其他等待中的 Session
        this.sessionQueues.delete(sessionId);
        this.drainWaitingSessions();
      }
    });
  }

  /**
   * 只要全局还有空余并发槽位且门外有人等位，就按 FIFO 顺序叫号放行
   */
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

  /**
   * 执行单个任务，并在遇到可重试错误时按指数退避延迟重试
   */
  private async runTaskWithRetry(task: QueuedTask): Promise<void> {
    while (true) {
      try {
        const result = await task.fn();
        task.resolve(result);
        return;
      } catch (err) {
        task.attempts += 1;
        // 仅当未超过最大重试次数，且调用方判定该错误允许重试时才继续
        const canRetry =
          task.attempts <= this.maxRetries && this.isRetryable(err);
        if (!canRetry) {
          task.reject(err);
          return;
        }
        // 指数退避：第 1 次等 base*1，第 2 次等 base*2，第 3 次等 base*4...
        const delayMs = this.baseRetryDelayMs * 2 ** (task.attempts - 1);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }
}
