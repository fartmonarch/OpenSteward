/**
 * Issue #2A：SSE 流式完整结束标志校验器
 *
 * 解决问题：
 * 长任务流式输出中途断连（TCP 提前关闭、代理超时）时，如果直接把已收到的半截文本
 * 当作完整回复并推进 Turn 状态，会导致下游误判任务完成或重复写入。
 * 只有严格检测到 `[DONE]` 或合法的 `finish_reason` 才允许状态机进入 completed。
 */

export interface SseValidationResult {
  complete: boolean;
  status: 'completed' | 'incomplete';
  fullText: string;
  sawDoneMarker: boolean;
  finishReason: string | null;
  chunkCount: number;
  reason?: string;
}

export class SseStreamGuard {
  private buffer = '';
  private fullText = '';
  private sawDoneMarker = false;
  private finishReason: string | null = null;
  private chunkCount = 0;

  feed(rawChunk: string): string[] {
    const deltas: string[] = [];
    this.buffer += rawChunk;
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() ?? '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload) continue;

      if (payload === '[DONE]') {
        this.sawDoneMarker = true;
        continue;
      }

      try {
        const parsed = JSON.parse(payload) as {
          choices?: Array<{
            delta?: { content?: string };
            finish_reason?: string | null;
          }>;
        };
        const choice = parsed.choices?.[0];
        if (choice?.delta?.content) {
          this.fullText += choice.delta.content;
          this.chunkCount += 1;
          deltas.push(choice.delta.content);
        }
        if (choice?.finish_reason) {
          this.finishReason = choice.finish_reason;
        }
      } catch {
        // 忽略非 JSON 心跳或注释行
      }
    }
    return deltas;
  }

  /** 在底层流关闭时调用：只有见到完整结束标志才放行推进状态 */
  finalize(): SseValidationResult {
    const hasValidFinish =
      this.finishReason === 'stop' ||
      this.finishReason === 'tool_calls' ||
      this.finishReason === 'length';
    const complete = this.sawDoneMarker || hasValidFinish;

    return {
      complete,
      status: complete ? 'completed' : 'incomplete',
      fullText: this.fullText,
      sawDoneMarker: this.sawDoneMarker,
      finishReason: this.finishReason,
      chunkCount: this.chunkCount,
      ...(complete
        ? {}
        : {
            reason:
              'Stream terminated without [DONE] marker or finish_reason; state transition blocked',
          }),
    };
  }
}
