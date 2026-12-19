import { describe, expect, it } from 'vitest';
import { TelemetryExporter } from '../src/core/telemetry.js';

describe('Issue #5: 异步可观测回流与熔断防护', () => {
  it('敏感正文自动脱敏，超出 64 KiB 上限自动截断标记', async () => {
    let exportedPayload = '';
    const exporter = new TelemetryExporter({
      maxBytes: 1024, // 测试用小上限验证截断逻辑
      transport: async (json) => {
        exportedPayload = json;
      },
    });

    const span = exporter.recordAndExportAsync({
      sessionId: 's1',
      turnId: 't1',
      model: 'deepseek-chat',
      queueWaitMs: 12,
      modelStreamMs: 340,
      promptTokens: 200,
      savedTokens: 150,
      status: 'ok',
      promptBody: 'SECRET_USER_PROMPT',
      responseBody: 'SECRET_MODEL_REPLY',
      metadata: { apiKey: 'sk-123456', filler: 'x'.repeat(2000) },
    });

    await new Promise((r) => setTimeout(r, 30));
    expect(span.truncated).toBe(true);
    expect(span.totalMs).toBe(352);
    expect(exportedPayload).not.toContain('SECRET_USER_PROMPT');
    expect(exportedPayload).not.toContain('sk-123456');
  });

  it('追踪端点阻塞超时时触发熔断，绝不拖慢主链路', async () => {
    const exporter = new TelemetryExporter({
      timeoutMs: 40,
      transport: async (_json, signal) => {
        await new Promise<void>((_, reject) => {
          const t = setTimeout(() => reject(new Error('never')), 5000);
          signal.addEventListener('abort', () => {
            clearTimeout(t);
            reject(new Error('aborted'));
          });
        });
      },
    });

    const start = Date.now();
    const span = exporter.recordAndExportAsync({
      sessionId: 's1',
      turnId: 't-timeout',
      model: 'deepseek-chat',
      queueWaitMs: 5,
      modelStreamMs: 100,
      promptTokens: 50,
      savedTokens: 0,
      status: 'ok',
    });
    // 主链路必须立即返回（< 20ms）
    expect(Date.now() - start).toBeLessThan(30);

    await new Promise((r) => setTimeout(r, 80));
    expect(span.exported).toBe(false);
    expect(exporter.timeoutCount).toBe(1);
    expect(exporter.droppedCount).toBe(1);
  });

  it('用户反馈评分绑定唯一 traceId 回流记录', () => {
    const exporter = new TelemetryExporter();
    const span = exporter.recordAndExportAsync({
      sessionId: 's1',
      turnId: 't-fb',
      model: 'deepseek-chat',
      queueWaitMs: 8,
      modelStreamMs: 210,
      promptTokens: 120,
      savedTokens: 80,
      status: 'ok',
    });

    exporter.recordFeedback(span.traceId, 5, '回答精准且无重复写入');
    const summary = exporter.getSummary();
    expect(summary.feedbackCount).toBe(1);
    expect(summary.avgScore).toBe(5);
  });
});
