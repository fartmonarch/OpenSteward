/**
 * Issue #1A：Runtime-Neutral 会话与事件契约
 *
 * 设计目标：
 * - 上层业务编排只依赖统一的会话控制指令（prompt / steer / followUp / abort）与标准化事件流，
 *   彻底隔离具体底层模型 SDK（Claude Agent SDK / Pi Agent Runtime / OpenAI Compatible / Mock）。
 * - 替换执行引擎时无需修改业务编排层、审批层或前端协议。
 */

export type RuntimeCommandType = 'prompt' | 'steer' | 'followUp' | 'abort';

export interface RuntimeCommand {
  type: RuntimeCommandType;
  sessionId: string;
  turnId: string;
  model: string;
  accountId?: string;
  content?: string;
  systemPrompt?: string;
  messages?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  reason?: string;
  signal?: AbortSignal;
}

export type RuntimeEventType =
  | 'turn.start'
  | 'text.delta'
  | 'thinking.delta'
  | 'tool.call'
  | 'turn.complete'
  | 'turn.incomplete'
  | 'turn.aborted'
  | 'turn.error';

export interface RuntimeEvent {
  type: RuntimeEventType;
  sessionId: string;
  turnId: string;
  engineId: string;
  model: string;
  timestamp: string;
  delta?: string;
  finishReason?: 'stop' | 'length' | 'tool_calls' | 'abort' | 'error';
  toolCall?: { id: string; name: string; args: Record<string, unknown> };
  error?: { code: string; message: string; scope?: 'model' | 'account' | 'network' };
  sseVerified?: boolean;
}

export interface AgentRuntimeAdapter {
  readonly engineId: string;
  execute(
    command: RuntimeCommand,
    onEvent: (event: RuntimeEvent) => void,
  ): Promise<{
    fullText: string;
    finishReason: NonNullable<RuntimeEvent['finishReason']>;
    sseVerified: boolean;
  }>;
  abort(sessionId: string, turnId?: string): Promise<void>;
}

/**
 * Runtime-Neutral 会话控制器：
 * 管理多轮执行指令（prompt / steer / followUp / abort）并支持热插拔底层适配器。
 */
export class RuntimeSessionController {
  private readonly activeAbortControllers = new Map<string, AbortController>();

  constructor(private adapter: AgentRuntimeAdapter) {}

  get engineId(): string {
    return this.adapter.engineId;
  }

  /** 在不改上层业务代码的前提下动态切换底层执行内核 */
  swapAdapter(nextAdapter: AgentRuntimeAdapter): void {
    this.adapter = nextAdapter;
  }

  async prompt(
    input: Omit<RuntimeCommand, 'type'>,
    onEvent: (event: RuntimeEvent) => void,
  ) {
    return this.dispatch({ ...input, type: 'prompt' }, onEvent);
  }

  /** steer：向当前运行轮次注入方向纠偏指令 */
  async steer(
    input: Omit<RuntimeCommand, 'type'>,
    onEvent: (event: RuntimeEvent) => void,
  ) {
    return this.dispatch({ ...input, type: 'steer' }, onEvent);
  }

  /** followUp：基于上轮结果发起受控续跑 */
  async followUp(
    input: Omit<RuntimeCommand, 'type'>,
    onEvent: (event: RuntimeEvent) => void,
  ) {
    return this.dispatch({ ...input, type: 'followUp' }, onEvent);
  }

  async abort(sessionId: string, turnId?: string): Promise<void> {
    const key = turnId ? `${sessionId}:${turnId}` : sessionId;
    const controller = this.activeAbortControllers.get(key);
    if (controller) {
      controller.abort();
      this.activeAbortControllers.delete(key);
    }
    await this.adapter.abort(sessionId, turnId);
  }

  private async dispatch(
    command: RuntimeCommand,
    onEvent: (event: RuntimeEvent) => void,
  ) {
    const key = `${command.sessionId}:${command.turnId}`;
    const controller = new AbortController();
    this.activeAbortControllers.set(key, controller);
    try {
      return await this.adapter.execute(
        { ...command, signal: command.signal ?? controller.signal },
        onEvent,
      );
    } finally {
      this.activeAbortControllers.delete(key);
    }
  }
}

/** 轻量可复用 Mock 适配器：支持控制输出文本、模拟中断或指定故障 */
export class MockRuntimeAdapter implements AgentRuntimeAdapter {
  public readonly engineId: string;
  public readonly receivedCommands: RuntimeCommand[] = [];

  constructor(
    engineId = 'mock-pi-runtime',
    private readonly options: {
      chunkDelayMs?: number;
      replyPrefix?: string;
    } = {},
  ) {
    this.engineId = engineId;
  }

  async execute(
    command: RuntimeCommand,
    onEvent: (event: RuntimeEvent) => void,
  ) {
    this.receivedCommands.push(command);
    const ts = () => new Date().toISOString();

    onEvent({
      type: 'turn.start',
      sessionId: command.sessionId,
      turnId: command.turnId,
      engineId: this.engineId,
      model: command.model,
      timestamp: ts(),
    });

    const prefix = this.options.replyPrefix ?? `[${this.engineId}:${command.type}]`;
    const body = `${prefix} 已处理「${(command.content ?? '').slice(0, 60)}」`;
    let fullText = '';

    for (let i = 0; i < body.length; i += 8) {
      if (command.signal?.aborted) {
        onEvent({
          type: 'turn.aborted',
          sessionId: command.sessionId,
          turnId: command.turnId,
          engineId: this.engineId,
          model: command.model,
          timestamp: ts(),
          finishReason: 'abort',
        });
        return { fullText, finishReason: 'abort' as const, sseVerified: false };
      }
      const delta = body.slice(i, i + 8);
      fullText += delta;
      onEvent({
        type: 'text.delta',
        sessionId: command.sessionId,
        turnId: command.turnId,
        engineId: this.engineId,
        model: command.model,
        timestamp: ts(),
        delta,
      });
      if (this.options.chunkDelayMs) {
        await new Promise((r) => setTimeout(r, this.options.chunkDelayMs));
      }
    }

    onEvent({
      type: 'turn.complete',
      sessionId: command.sessionId,
      turnId: command.turnId,
      engineId: this.engineId,
      model: command.model,
      timestamp: ts(),
      finishReason: 'stop',
      sseVerified: true,
    });

    return { fullText, finishReason: 'stop' as const, sseVerified: true };
  }

  async abort(): Promise<void> {
    // AbortSignal 已处理中断
  }
}
