export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface StreamOptions {
  messages: ChatMessage[];
  onDelta: (chunk: string) => void;
  signal?: AbortSignal;
}

export interface StreamResult {
  fullText: string;
  mode: 'live' | 'mock';
  model: string;
}

/**
 * 轻量流式 LLM 客户端：
 * - 配置了 LLM_API_KEY 时：调用 OpenAI 兼容的 Chat Completions SSE 流式接口（支持 DeepSeek 等）
 * - 未配置 LLM_API_KEY 时：自动降级为本地 Mock 流式输出，方便零配置验收与演示
 */
export class LlmClient {
  constructor(private readonly config: LlmConfig) {}

  get isLive(): boolean {
    return Boolean(this.config.apiKey.trim());
  }

  async streamChat(options: StreamOptions): Promise<StreamResult> {
    if (!this.isLive) {
      return this.streamMock(options);
    }

    const endpoint = `${this.config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.config.apiKey}`,
      },
      body: JSON.stringify({
        model: this.config.model,
        messages: options.messages,
        stream: true,
      }),
      signal: options.signal,
    });

    if (!response.ok || !response.body) {
      const errText = await response.text().catch(() => '');
      throw new Error(`LLM API error (${response.status}): ${errText.slice(0, 300)}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;

        try {
          const parsed = JSON.parse(payload) as {
            choices?: Array<{ delta?: { content?: string } }>;
          };
          const delta = parsed.choices?.[0]?.delta?.content;
          if (delta) {
            fullText += delta;
            options.onDelta(delta);
          }
        } catch {
          // 忽略非标准 SSE 注释或心跳帧
        }
      }
    }

    return { fullText, mode: 'live', model: this.config.model };
  }

  private async streamMock(options: StreamOptions): Promise<StreamResult> {
    const lastUser =
      [...options.messages].reverse().find((m) => m.role === 'user')?.content ?? '';
    const reply =
      `[Mock 流式模式] 已收到你的消息：「${lastUser.slice(0, 60)}」。` +
      `本次请求已通过 GroupQueue 串行调度，并由 PromptBudgetManager 完成上下文预算组装（共注入 ${options.messages.length} 条消息）。` +
      `如需接入真实模型，请在 .env 中配置 LLM_API_KEY。`;

    let fullText = '';
    const step = 6;
    for (let i = 0; i < reply.length; i += step) {
      if (options.signal?.aborted) {
        throw new Error('Request aborted');
      }
      const chunk = reply.slice(i, i + step);
      fullText += chunk;
      options.onDelta(chunk);
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    return { fullText, mode: 'mock', model: 'mock-steward-v1' };
  }
}
