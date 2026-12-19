import crypto from 'node:crypto';

/**
 * Issue #5A：异步可观测回流导出器（OpenTelemetry / Langfuse 风格）
 *
 * 硬性防护边界：
 * 1. 64 KiB（65,536 bytes）字节上限：超出自动剥离大字段并标记 truncated，防打爆追踪管道。
 * 2. 3 秒超时熔断：导出全程异步且受 AbortController 超时控制，追踪端点故障零拖慢主链路。
 * 3. 敏感正文脱敏：自动剥离 prompt/response 正文与密钥字段，仅保留字节长度与 SHA-256 摘要。
 * 4. 耗时拆分：明确区分 queueWaitMs（排队等待）与 modelStreamMs（模型传输）。
 * 5. 反馈回流：用户点赞/点踩评分绑定唯一 traceId 回流记录。
 */
export const TELEMETRY_MAX_BYTES = 64 * 1024; // 64 KiB
export const TELEMETRY_TIMEOUT_MS = 3_000; // 3s

export interface TraceSpanRecord {
  traceId: string;
  sessionId: string;
  turnId: string;
  model: string;
  queueWaitMs: number;
  modelStreamMs: number;
  totalMs: number;
  promptTokens: number;
  savedTokens: number;
  status: 'ok' | 'incomplete' | 'error';
  payloadHash: string;
  payloadBytes: number;
  truncated: boolean;
  exported: boolean;
  exportError?: string;
  feedback?: { score: number; comment?: string; recordedAt: string };
  createdAt: string;
}

export type TelemetryTransport = (
  payloadJson: string,
  signal: AbortSignal,
) => Promise<void>;

export class TelemetryExporter {
  private readonly spans = new Map<string, TraceSpanRecord>();
  private readonly order: string[] = [];
  private readonly maxBytes: number;
  private readonly timeoutMs: number;
  private readonly transport: TelemetryTransport;
  public droppedCount = 0;
  public timeoutCount = 0;
  public truncatedCount = 0;

  constructor(options: {
    maxBytes?: number;
    timeoutMs?: number;
    transport?: TelemetryTransport;
  } = {}) {
    this.maxBytes = options.maxBytes ?? TELEMETRY_MAX_BYTES;
    this.timeoutMs = options.timeoutMs ?? TELEMETRY_TIMEOUT_MS;
    this.transport = options.transport ?? (async () => {});
  }

  /** 对敏感正文与密钥进行不可逆脱敏：仅保留哈希与字节长度 */
  sanitizePayload(raw: {
    promptBody?: string;
    responseBody?: string;
    metadata?: Record<string, unknown>;
  }): { payloadHash: string; payloadBytes: number; safeMeta: Record<string, unknown> } {
    const combined = `${raw.promptBody ?? ''}\n---\n${raw.responseBody ?? ''}`;
    const payloadHash = crypto.createHash('sha256').update(combined).digest('hex');
    const payloadBytes = Buffer.byteLength(combined, 'utf-8');

    const safeMeta: Record<string, unknown> = {};
    const sensitiveKey = /key|token|secret|password|auth|body|prompt|response/i;
    for (const [k, v] of Object.entries(raw.metadata ?? {})) {
      safeMeta[k] = sensitiveKey.test(k) ? '[REDACTED]' : v;
    }
    return { payloadHash, payloadBytes, safeMeta };
  }

  /**
   * 记录一条 Trace 并立即非阻塞触发异步导出（调用方主链路绝不被追踪端点阻塞）
   */
  recordAndExportAsync(input: {
    traceId?: string;
    sessionId: string;
    turnId: string;
    model: string;
    queueWaitMs: number;
    modelStreamMs: number;
    promptTokens: number;
    savedTokens: number;
    status: TraceSpanRecord['status'];
    promptBody?: string;
    responseBody?: string;
    metadata?: Record<string, unknown>;
  }): TraceSpanRecord {
    const traceId = input.traceId ?? `tr_${crypto.randomUUID().slice(0, 12)}`;
    const { payloadHash, payloadBytes, safeMeta } = this.sanitizePayload({
      promptBody: input.promptBody,
      responseBody: input.responseBody,
      metadata: input.metadata,
    });

    const baseEnvelope = {
      traceId,
      sessionId: input.sessionId,
      turnId: input.turnId,
      model: input.model,
      queueWaitMs: input.queueWaitMs,
      modelStreamMs: input.modelStreamMs,
      totalMs: input.queueWaitMs + input.modelStreamMs,
      promptTokens: input.promptTokens,
      savedTokens: input.savedTokens,
      status: input.status,
      payloadHash,
      payloadBytes,
      safeMeta,
    };

    let serialized = JSON.stringify(baseEnvelope);
    let truncated = false;
    if (Buffer.byteLength(serialized, 'utf-8') > this.maxBytes) {
      truncated = true;
      this.truncatedCount += 1;
      // 超过 64 KiB 上限：剥离 safeMeta，确保核心指标仍可安全导出
      serialized = JSON.stringify({
        ...baseEnvelope,
        safeMeta: { truncated: true },
      });
    }

    const record: TraceSpanRecord = {
      traceId,
      sessionId: input.sessionId,
      turnId: input.turnId,
      model: input.model,
      queueWaitMs: input.queueWaitMs,
      modelStreamMs: input.modelStreamMs,
      totalMs: input.queueWaitMs + input.modelStreamMs,
      promptTokens: input.promptTokens,
      savedTokens: input.savedTokens,
      status: input.status,
      payloadHash,
      payloadBytes,
      truncated,
      exported: false,
      createdAt: new Date().toISOString(),
    };

    this.spans.set(traceId, record);
    this.order.unshift(traceId);
    if (this.order.length > 100) {
      const evicted = this.order.pop()!;
      this.spans.delete(evicted);
    }

    // 异步熔断导出：不 await，主链路立即返回
    void this.exportWithTimeout(record, serialized);
    return record;
  }

  private async exportWithTimeout(
    record: TraceSpanRecord,
    payloadJson: string,
  ): Promise<void> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(`Telemetry export timeout (${this.timeoutMs}ms)`));
      }, this.timeoutMs);
    });

    try {
      await Promise.race([
        this.transport(payloadJson, controller.signal),
        timeoutPromise,
      ]);
      record.exported = true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      record.exported = false;
      record.exportError = msg;
      this.droppedCount += 1;
      if (msg.toLowerCase().includes('timeout')) {
        this.timeoutCount += 1;
      }
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** 将用户反馈绑定到唯一 traceId 回流评分 */
  recordFeedback(traceId: string, score: number, comment?: string): TraceSpanRecord {
    const span = this.spans.get(traceId);
    if (!span) {
      throw new Error(`Trace not found: ${traceId}`);
    }
    span.feedback = {
      score,
      comment: comment?.trim() || undefined,
      recordedAt: new Date().toISOString(),
    };
    return span;
  }

  getSummary() {
    const recent = this.order.map((id) => this.spans.get(id)!).filter(Boolean);
    const feedbacks = recent.filter((s) => s.feedback !== undefined);
    const avgScore = feedbacks.length
      ? Number(
          (
            feedbacks.reduce((acc, s) => acc + (s.feedback?.score ?? 0), 0) /
            feedbacks.length
          ).toFixed(2),
        )
      : null;

    return {
      maxBytes: this.maxBytes,
      timeoutMs: this.timeoutMs,
      totalTraces: recent.length,
      truncatedCount: this.truncatedCount,
      timeoutCount: this.timeoutCount,
      droppedCount: this.droppedCount,
      feedbackCount: feedbacks.length,
      avgScore,
      recentSpans: recent.slice(0, 20),
    };
  }
}
