import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Server } from 'node:http';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { WebSocket, WebSocketServer } from 'ws';
import { StewardDB } from './db.js';
import { GroupQueue } from './core/group-queue.js';
import { MemoryStore, type MemoryKind } from './core/memory-store.js';
import {
  assemblePromptWithBudget,
  estimateTokens,
} from './core/prompt-budget.js';
import { createDefaultToolRegistry } from './core/tool-policy.js';
import { DurableLedger } from './core/durable-ledger.js';
import { LlmClient } from './llm/client.js';

// 加载 .env（Node 22+ 原生支持，文件不存在时静默忽略）
try {
  process.loadEnvFile();
} catch {
  // ignore missing .env
}

const PORT = Number(process.env.PORT ?? 3000);
const MAX_CONCURRENT_SESSIONS = Number(process.env.MAX_CONCURRENT_SESSIONS ?? 4);
const PROMPT_TOKEN_BUDGET = Number(process.env.PROMPT_TOKEN_BUDGET ?? 4000);

const db = new StewardDB(path.resolve(process.cwd(), 'data', 'opensteward.db'));
const memoryStore = new MemoryStore(db);
const sandboxDir = path.resolve(process.cwd(), 'data', 'sandbox');
const toolRegistry = createDefaultToolRegistry();
const durableLedger = new DurableLedger(db, toolRegistry, sandboxDir);
const groupQueue = new GroupQueue({
  maxConcurrency: MAX_CONCURRENT_SESSIONS,
  maxRetries: 2,
  baseRetryDelayMs: 300,
});
const llmClient = new LlmClient({
  apiKey: process.env.LLM_API_KEY ?? '',
  baseUrl: process.env.LLM_BASE_URL ?? 'https://api.deepseek.com/v1',
  model: process.env.LLM_MODEL ?? 'deepseek-chat',
});

// ─── WebSocket 实时广播器 ─────────────────────────────────────
const wsClients = new Set<WebSocket>();

function broadcast(event: Record<string, unknown>): void {
  const payload = JSON.stringify(event);
  for (const client of wsClients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  }
}

// ─── Hono HTTP 路由 ───────────────────────────────────────────
const app = new Hono();

app.get('/', (c) => {
  const htmlPath = path.resolve(process.cwd(), 'public', 'index.html');
  const html = fs.readFileSync(htmlPath, 'utf-8');
  return c.html(html);
});

app.get('/api/health', (c) => {
  return c.json({
    status: 'healthy',
    llmMode: llmClient.isLive ? 'live' : 'mock',
    queue: groupQueue.getSnapshot(),
  });
});

app.get('/api/sessions', (c) => {
  return c.json({ sessions: db.listSessions('default') });
});

app.post('/api/sessions', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { title?: string };
  const id = `sess_${crypto.randomUUID().slice(0, 8)}`;
  const title = body.title?.trim() || `会话 ${id.slice(-4)}`;
  const session = db.createSession(id, 'default', title);
  return c.json({ session }, 201);
});

app.get('/api/sessions/:id/messages', (c) => {
  const sessionId = c.req.param('id');
  return c.json({ messages: db.listMessages(sessionId) });
});

app.get('/api/memories', (c) => {
  return c.json({ memories: memoryStore.list('default') });
});

app.post('/api/memories', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    kind?: MemoryKind;
    content?: string;
    priority?: number;
  };
  if (!body.content?.trim()) {
    return c.json({ error: 'content is required' }, 400);
  }
  const kind: MemoryKind =
    body.kind === 'rule' || body.kind === 'preference' || body.kind === 'fact'
      ? body.kind
      : 'fact';
  const memory = memoryStore.add({
    workspaceId: 'default',
    kind,
    content: body.content,
    priority: body.priority,
  });
  return c.json({ memory }, 201);
});

app.delete('/api/memories/:id', (c) => {
  const ok = memoryStore.remove(c.req.param('id'));
  return c.json({ deleted: ok });
});

// ─── 模块 C：工具风险门控、HITL 人工审批与 Durable 幂等账本 ─────
app.get('/api/tools', (c) => {
  return c.json({ tools: toolRegistry.list() });
});

app.get('/api/approvals', (c) => {
  const sessionId = c.req.query('sessionId');
  return c.json({
    pending: durableLedger.listPending(sessionId),
    recent: durableLedger.listRecent(sessionId, 20),
  });
});

app.post('/api/sessions/:id/tools/invoke', async (c) => {
  const sessionId = c.req.param('id');
  const session = db.getSession(sessionId);
  if (!session) {
    return c.json({ error: 'Session not found' }, 404);
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    toolName?: string;
    args?: Record<string, unknown>;
    turnId?: string;
    toolCallId?: string;
  };
  if (!body.toolName?.trim()) {
    return c.json({ error: 'toolName is required' }, 400);
  }

  try {
    const res = await durableLedger.invoke({
      sessionId,
      turnId: body.turnId?.trim() || `turn_tool_${crypto.randomUUID().slice(0, 6)}`,
      toolCallId: body.toolCallId?.trim() || `call_${crypto.randomUUID().slice(0, 6)}`,
      toolName: body.toolName.trim(),
      args: body.args ?? {},
    });

    if (res.requiresApproval) {
      broadcast({ type: 'approval.required', invocation: res.invocation });
    } else {
      broadcast({
        type: 'tool.completed',
        invocation: res.invocation,
        result: res.result,
        idempotentHit: res.idempotentHit,
      });
    }
    return c.json(res);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: message }, 400);
  }
});

app.post('/api/approvals/:id/approve', async (c) => {
  const invocationId = c.req.param('id');
  const body = (await c.req.json().catch(() => ({}))) as {
    expectedArgsHash?: string;
    note?: string;
  };
  if (!body.expectedArgsHash?.trim()) {
    return c.json({ error: 'expectedArgsHash is required' }, 400);
  }

  try {
    const res = await durableLedger.approve(
      invocationId,
      body.expectedArgsHash.trim(),
      body.note,
    );
    broadcast({
      type: 'tool.completed',
      invocation: res.invocation,
      result: res.result,
      idempotentHit: res.idempotentHit,
    });
    return c.json(res);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: message }, 400);
  }
});

app.post('/api/approvals/:id/reject', async (c) => {
  const invocationId = c.req.param('id');
  const body = (await c.req.json().catch(() => ({}))) as { note?: string };
  try {
    const invocation = durableLedger.reject(invocationId, body.note);
    broadcast({ type: 'approval.rejected', invocation });
    return c.json({ invocation });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: message }, 400);
  }
});

/**
 * 核心对话入口：
 * 请求进入 → 落盘用户消息 → 投递进 GroupQueue（同会话串行） → 组装 Prompt 预算 → 流式推送 WebSocket → 落盘助手回复
 */
app.post('/api/sessions/:id/chat', async (c) => {
  const sessionId = c.req.param('id');
  const session = db.getSession(sessionId);
  if (!session) {
    return c.json({ error: 'Session not found' }, 404);
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    content?: string;
    tokenBudget?: number;
  };
  const userInput = body.content?.trim();
  if (!userInput) {
    return c.json({ error: 'content is required' }, 400);
  }

  const turnId = `turn_${crypto.randomUUID().slice(0, 8)}`;
  const userMsgId = `msg_${crypto.randomUUID().slice(0, 8)}`;
  const workspace = db.getWorkspace(session.workspace_id)!;

  broadcast({
    type: 'turn.queued',
    sessionId,
    turnId,
    queue: groupQueue.getSnapshot(),
  });

  // 投递到 GroupQueue：保证同一 Session 严格按入队顺序读写历史与调用模型
  const result = await groupQueue.enqueue(sessionId, async () => {
    const historyBefore = db.listMessages(sessionId);
    db.appendMessage({
      id: userMsgId,
      session_id: sessionId,
      role: 'user',
      content: userInput,
      token_estimate: estimateTokens(userInput),
    });

    const memories = memoryStore.retrieve(workspace.id, userInput, 8);
    const assembled = assemblePromptWithBudget({
      systemPrompt: workspace.system_prompt,
      memories,
      history: historyBefore,
      userInput,
      tokenBudget: body.tokenBudget ?? PROMPT_TOKEN_BUDGET,
    });

    broadcast({
      type: 'turn.started',
      sessionId,
      turnId,
      budgetStats: assembled.stats,
      queue: groupQueue.getSnapshot(),
    });

    const streamRes = await llmClient.streamChat({
      messages: assembled.messages,
      onDelta: (chunk) => {
        broadcast({
          type: 'turn.delta',
          sessionId,
          turnId,
          delta: chunk,
        });
      },
    });

    const assistantMsg = db.appendMessage({
      id: `msg_${crypto.randomUUID().slice(0, 8)}`,
      session_id: sessionId,
      role: 'assistant',
      content: streamRes.fullText,
      token_estimate: estimateTokens(streamRes.fullText),
    });

    broadcast({
      type: 'turn.completed',
      sessionId,
      turnId,
      message: assistantMsg,
      budgetStats: assembled.stats,
      model: streamRes.model,
      mode: streamRes.mode,
    });

    return {
      turnId,
      message: assistantMsg,
      budgetStats: assembled.stats,
      model: streamRes.model,
      mode: streamRes.mode,
    };
  });

  return c.json(result);
});

// ─── 启动 HTTP Server 并挂载 WebSocket upgrade 握手 ───────────
const server = serve(
  { fetch: app.fetch, port: PORT },
  (info) => {
    console.log(
      `[OpenSteward] Server running at http://127.0.0.1:${info.port} (LLM mode: ${
        llmClient.isLive ? 'live' : 'mock'
      })`,
    );
  },
) as Server;

const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (request, socket, head) => {
  if (request.url === '/ws') {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  } else {
    socket.destroy();
  }
});

wss.on('connection', (ws) => {
  wsClients.add(ws);
  ws.send(
    JSON.stringify({
      type: 'connected',
      llmMode: llmClient.isLive ? 'live' : 'mock',
      queue: groupQueue.getSnapshot(),
    }),
  );
  ws.on('close', () => {
    wsClients.delete(ws);
  });
});
