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
import { RateLimitRouter } from './core/rate-limit-router.js';
import { assembleCapabilities } from './core/capability-assembler.js';
import { GroupOrchestrator } from './core/group-orchestrator.js';
import {
  assembleDeclarativeSystemPrompt,
  RunnerProcessSupervisor,
} from './core/prompt-assembler.js';
import { evaluateContextBudget } from './core/context-guard.js';
import {
  archiveHistoricalImages,
  EphemeralScreenshotPool,
} from './core/multimodal-guard.js';
import {
  StructuredMemoryService,
  type StructuredMemoryCategory,
} from './core/structured-memory.js';
import { TelemetryExporter } from './core/telemetry.js';
import { LlmClient } from './llm/client.js';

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
const structuredMemory = new StructuredMemoryService(db);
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

// ─── Issue #1–#5 核心运行时组件实例化 ──────────────────────────
const rateLimitRouter = new RateLimitRouter([
  { accountId: 'acct-primary', model: 'deepseek-chat', priority: 1 },
  { accountId: 'acct-primary', model: 'deepseek-reasoner', priority: 2 },
  { accountId: 'acct-backup', model: 'claude-3-7-sonnet', priority: 3 },
]);

const runnerSupervisor = new RunnerProcessSupervisor();
const screenshotPool = new EphemeralScreenshotPool(8, 8 * 1024 * 1024);
const telemetryExporter = new TelemetryExporter();

// 确保演示用的跨工作区存在
if (!db.getWorkspace('ws-engineering')) {
  db.db
    .prepare(
      'INSERT INTO workspaces (id, name, system_prompt, created_at) VALUES (?, ?, ?, ?)',
    )
    .run(
      'ws-engineering',
      'Engineering Workspace',
      '你是工程交付助手，遵循版本化记忆授权。',
      new Date().toISOString(),
    );
}

const demoCapabilities = assembleCapabilities([
  {
    kind: 'skill',
    name: 'code-review',
    layer: 'builtin',
    sourcePath: '/opt/opensteward/skills/builtin/code-review',
    files: { 'SKILL.md': '# Builtin Code Review v1' },
    description: '基础代码审查规范',
  },
  {
    kind: 'skill',
    name: 'code-review',
    layer: 'workspace',
    sourcePath: '/workspace/skills/code-review',
    files: { 'SKILL.md': '# Workspace Code Review v2 (strict)' },
    description: '工作区覆盖版严格审查规范',
  },
  {
    kind: 'skill',
    name: 'incident-triage',
    layer: 'managed',
    sourcePath: '/etc/opensteward/managed/incident-triage',
    files: { 'SKILL.md': '# Managed Incident Triage Runbook' },
    description: '团队托管故障分诊手册',
  },
  {
    kind: 'mcp',
    name: 'filesystem-ro',
    layer: 'project',
    sourcePath: '/repo/.mcp/filesystem-ro',
    files: { 'server.json': '{"transport":"stdio","readOnly":true}' },
    description: '只读文件系统 MCP 服务',
  },
  {
    kind: 'mcp',
    name: 'browser-use',
    layer: 'plugin',
    sourcePath: '/plugins/browser-use',
    files: { 'manifest.json': '{"version":"1.2.0","sandbox":"ro"}' },
    description: '插件级浏览器自动化 MCP',
  },
]);

const groupOrchestrator = new GroupOrchestrator({
  groupId: 'grp-release-review',
  members: [
    { id: 'planner', role: '规划者' },
    { id: 'executor', role: '执行者' },
    { id: 'reviewer', role: '审校者' },
  ],
  allowedDelegateTools: ['system_status', 'read_sandbox_file'],
  maxSteps: 12,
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

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
};

function serveStaticOrFallback(reqPath: string) {
  const webDist = path.resolve(process.cwd(), 'web', 'dist');
  const cleanRel = reqPath.replace(/^\/+/, '');
  if (fs.existsSync(webDist)) {
    const candidate = cleanRel ? path.join(webDist, cleanRel) : path.join(webDist, 'index.html');
    const resolved = path.resolve(candidate);
    if (resolved.startsWith(webDist) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      const ext = path.extname(resolved).toLowerCase();
      return {
        body: fs.readFileSync(resolved),
        contentType: MIME_MAP[ext] ?? 'application/octet-stream',
      };
    }
    const indexHtml = path.join(webDist, 'index.html');
    if (fs.existsSync(indexHtml)) {
      return {
        body: fs.readFileSync(indexHtml),
        contentType: 'text/html; charset=utf-8',
      };
    }
  }
  const fallback = path.resolve(process.cwd(), 'public', 'index.html');
  return {
    body: fs.readFileSync(fallback),
    contentType: 'text/html; charset=utf-8',
  };
}

app.get('/api/health', (c) => {
  return c.json({
    status: 'healthy',
    llmMode: llmClient.isLive ? 'live' : 'mock',
    queue: groupQueue.getSnapshot(),
    runtime: rateLimitRouter.getSnapshot(),
  });
});

app.get('/api/workspaces', (c) => {
  const rows = db.db
    .prepare('SELECT * FROM workspaces ORDER BY created_at ASC')
    .all();
  return c.json({ workspaces: rows });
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
  return c.json({ messages: db.listMessages(c.req.param('id')) });
});

// ─── 旧版工作区简单记忆 API（兼容保留） ───────────────────────
app.get('/api/memories', (c) => c.json({ memories: memoryStore.list('default') }));
app.post('/api/memories', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    kind?: MemoryKind;
    content?: string;
    priority?: number;
  };
  if (!body.content?.trim()) return c.json({ error: 'content is required' }, 400);
  const kind: MemoryKind =
    body.kind === 'rule' || body.kind === 'preference' || body.kind === 'fact'
      ? body.kind
      : 'fact';
  return c.json({ memory: memoryStore.add({ workspaceId: 'default', kind, content: body.content, priority: body.priority }) }, 201);
});
app.delete('/api/memories/:id', (c) => c.json({ deleted: memoryStore.remove(c.req.param('id')) }));

// ─── Issue #1：执行内核状态、限流降级、6 层能力装配 ─────────────
app.get('/api/capabilities', (c) => c.json(demoCapabilities));
app.get('/api/runtime/status', (c) => {
  return c.json({
    rateLimiter: rateLimitRouter.getSnapshot(),
    runners: runnerSupervisor.getSnapshot(),
    rebuildCount: runnerSupervisor.rebuildCount,
  });
});
app.post('/api/runtime/simulate-limit', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    scope?: 'model' | 'account';
    accountId?: string;
    model?: string;
  };
  const scope = body.scope === 'account' ? 'account' : 'model';
  const accountId = body.accountId ?? 'acct-primary';
  const model = body.model ?? 'deepseek-chat';
  const rec = rateLimitRouter.reportFailure(
    accountId,
    model,
    scope === 'account' ? 401 : 429,
    scope === 'account' ? 'invalid_api_key' : 'rate_limit_exceeded',
  );
  return c.json({ record: rec, snapshot: rateLimitRouter.getSnapshot() });
});

// ─── Issue #2：群聊 v1 编排器 ──────────────────────────────────
app.get('/api/groups/demo', (c) => c.json(groupOrchestrator.getSnapshot()));
app.post('/api/groups/demo/dispatch', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    senderId?: string;
    userBody?: string;
    actionType?: 'handoff' | 'delegate_tool' | 'request_approval' | 'finish';
    targetMemberId?: string;
    toolName?: string;
    reason?: string;
  };
  const decision = groupOrchestrator.dispatch({
    protocolVersion: 'v1',
    groupId: groupOrchestrator.groupId,
    step: 0,
    senderId: body.senderId ?? 'planner',
    userBody: body.userBody ?? '协同推进任务',
    dispatchActions: body.actionType
      ? [
          {
            type: body.actionType,
            targetMemberId: body.targetMemberId,
            toolName: body.toolName,
            reason: body.reason,
          },
        ]
      : [],
  });
  return c.json({ decision, snapshot: groupOrchestrator.getSnapshot() });
});
app.post('/api/groups/demo/resolve', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    memberId?: string;
    approved?: boolean;
  };
  if (body.memberId) {
    groupOrchestrator.resolveMemberApproval(body.memberId, body.approved !== false);
  }
  return c.json({ snapshot: groupOrchestrator.getSnapshot() });
});

// ─── Issue #3：声明式提示词、窗口核算与多模态有界池 ─────────────
app.get('/api/context/budget', (c) => {
  const bundle = assembleDeclarativeSystemPrompt({
    identity: db.getWorkspace('default')?.system_prompt ?? '',
    policies: '高危写/删工具必须经精确哈希人工审批；超时不确定结果冻结待核对。',
    capabilities: demoCapabilities.entries
      .map((e) => `${e.kind}:${e.name}@${e.winningLayer}`)
      .join('\n'),
    memory: structuredMemory
      .listByWorkspace('default')
      .map((m) => `[${m.category}:v${m.version}] ${m.content}`)
      .join('\n'),
  });
  const check = evaluateContextBudget({
    modelWindowTokens: 8192,
    systemPrompt: bundle.renderedText,
    memoryBlock: bundle.sections.memory ?? '',
    mcpToolSchemas: demoCapabilities.entries
      .filter((e) => e.kind === 'mcp')
      .map((e) => ({ name: e.name, schemaJson: JSON.stringify(e) })),
  });
  const archivedPreview = archiveHistoricalImages([
    {
      role: 'user',
      content: '历史错误截图示例',
      imageRefs: [{ id: 'hist_img_01', mimeType: 'image/png', byteSize: 48200 }],
    },
  ]);
  return c.json({
    bundleHash: bundle.bundleHash,
    orderedKeys: bundle.orderedKeys,
    budgetCheck: check,
    screenshotPool: screenshotPool.getStats(),
    archivedPreview,
  });
});
app.post('/api/multimodal/screenshot', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    id?: string;
    base64Data?: string;
  };
  const entry = screenshotPool.put({
    id: body.id?.trim() || `shot_${crypto.randomUUID().slice(0, 6)}`,
    sessionId: 'default-session',
    mimeType: 'image/png',
    base64Data: body.base64Data ?? 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ',
  });
  return c.json({ stored: { ...entry, base64Data: `[${entry.byteSize}B]` }, stats: screenshotPool.getStats() });
});
app.post('/api/multimodal/consume', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { id?: string };
  const entry = body.id ? screenshotPool.consumeOnce(body.id) : null;
  return c.json({
    consumed: Boolean(entry),
    id: body.id,
    stats: screenshotPool.getStats(),
  });
});

// ─── Issue #4：分层结构化记忆与跨工作区版本授权 ─────────────────
app.get('/api/structured-memories', (c) => {
  const wsId = c.req.query('workspaceId') ?? 'default';
  return c.json({
    memories: structuredMemory.listByWorkspace(wsId),
    grants: structuredMemory.listGrants(),
  });
});
app.post('/api/structured-memories', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    workspaceId?: string;
    category?: StructuredMemoryCategory;
    content?: string;
    expiresAt?: string | null;
  };
  if (!body.content?.trim()) return c.json({ error: 'content is required' }, 400);
  const category: StructuredMemoryCategory =
    body.category && ['fact', 'decision', 'lesson', 'todo'].includes(body.category)
      ? body.category
      : 'fact';
  const memory = structuredMemory.create({
    workspaceId: body.workspaceId ?? 'default',
    category,
    content: body.content,
    sourceSessionId: 'default-session',
    expiresAt: body.expiresAt ?? null,
  });
  return c.json({ memory }, 201);
});
app.patch('/api/structured-memories/:id', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    expectedVersion?: number;
    content?: string;
  };
  if (!body.content?.trim() || typeof body.expectedVersion !== 'number') {
    return c.json({ error: 'expectedVersion and content are required' }, 400);
  }
  try {
    const res = structuredMemory.update({
      entryId: c.req.param('id'),
      expectedVersion: body.expectedVersion,
      content: body.content,
    });
    return c.json(res);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 409);
  }
});
app.post('/api/structured-memories/:id/grant', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { targetWorkspaceId?: string };
  try {
    const grant = structuredMemory.grantToWorkspace(
      c.req.param('id'),
      body.targetWorkspaceId ?? 'ws-engineering',
    );
    return c.json({ grant });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

// ─── Issue #5：可观测追踪与隔离对照评测报告 ─────────────────────
app.get('/api/telemetry', (c) => c.json(telemetryExporter.getSummary()));
app.post('/api/telemetry/:traceId/feedback', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    score?: number;
    comment?: string;
  };
  try {
    const span = telemetryExporter.recordFeedback(
      c.req.param('traceId'),
      Number(body.score ?? 5),
      body.comment,
    );
    return c.json({ span });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 404);
  }
});
app.get('/api/eval/report', (c) => {
  const reportPath = path.resolve(process.cwd(), 'data', 'eval', 'eval-report.json');
  if (!fs.existsSync(reportPath)) {
    return c.json({ available: false, message: '请先运行 npm run eval:isolated' });
  }
  return c.json({
    available: true,
    ...JSON.parse(fs.readFileSync(reportPath, 'utf-8')),
  });
});

// ─── 模块 C：工具风险门控、HITL 人工审批与 Durable 幂等账本 ─────
app.get('/api/tools', (c) => c.json({ tools: toolRegistry.list() }));
app.get('/api/approvals', (c) => {
  const sessionId = c.req.query('sessionId');
  return c.json({
    pending: durableLedger.listPending(sessionId),
    recent: durableLedger.listRecent(sessionId, 20),
  });
});
app.post('/api/sessions/:id/tools/invoke', async (c) => {
  const sessionId = c.req.param('id');
  if (!db.getSession(sessionId)) return c.json({ error: 'Session not found' }, 404);
  const body = (await c.req.json().catch(() => ({}))) as {
    toolName?: string;
    args?: Record<string, unknown>;
    turnId?: string;
    toolCallId?: string;
  };
  if (!body.toolName?.trim()) return c.json({ error: 'toolName is required' }, 400);
  try {
    const res = await durableLedger.invoke({
      sessionId,
      turnId: body.turnId?.trim() || `turn_tool_${crypto.randomUUID().slice(0, 6)}`,
      toolCallId: body.toolCallId?.trim() || `call_${crypto.randomUUID().slice(0, 6)}`,
      toolName: body.toolName.trim(),
      args: body.args ?? {},
    });
    broadcast(
      res.requiresApproval
        ? { type: 'approval.required', invocation: res.invocation }
        : {
            type: 'tool.completed',
            invocation: res.invocation,
            result: res.result,
            idempotentHit: res.idempotentHit,
          },
    );
    return c.json(res);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});
app.post('/api/approvals/:id/approve', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    expectedArgsHash?: string;
    note?: string;
  };
  if (!body.expectedArgsHash?.trim()) {
    return c.json({ error: 'expectedArgsHash is required' }, 400);
  }
  try {
    const res = await durableLedger.approve(
      c.req.param('id'),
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
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});
app.post('/api/approvals/:id/reject', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { note?: string };
  try {
    const invocation = durableLedger.reject(c.req.param('id'), body.note);
    broadcast({ type: 'approval.rejected', invocation });
    return c.json({ invocation });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});

// ─── 核心对话入口（集成 Runner 哈希监管 + 冻结快照 + 异步 Trace） ───
app.post('/api/sessions/:id/chat', async (c) => {
  const sessionId = c.req.param('id');
  const session = db.getSession(sessionId);
  if (!session) return c.json({ error: 'Session not found' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as {
    content?: string;
    tokenBudget?: number;
  };
  const userInput = body.content?.trim();
  if (!userInput) return c.json({ error: 'content is required' }, 400);

  const turnId = `turn_${crypto.randomUUID().slice(0, 8)}`;
  const userMsgId = `msg_${crypto.randomUUID().slice(0, 8)}`;
  const workspace = db.getWorkspace(session.workspace_id)!;
  const queuedAt = Date.now();

  broadcast({
    type: 'turn.queued',
    sessionId,
    turnId,
    queue: groupQueue.getSnapshot(),
  });

  const result = await groupQueue.enqueue(sessionId, async () => {
    const startedAt = Date.now();
    const queueWaitMs = startedAt - queuedAt;
    const historyBefore = db.listMessages(sessionId);
    db.appendMessage({
      id: userMsgId,
      session_id: sessionId,
      role: 'user',
      content: userInput,
      token_estimate: estimateTokens(userInput),
    });

    const memories = memoryStore.retrieve(workspace.id, userInput, 8);
    const frozenRecall = structuredMemory.recallWithFrozenSnapshot({
      turnId,
      workspaceId: workspace.id,
      query: userInput,
    });

    const promptBundle = assembleDeclarativeSystemPrompt({
      identity: workspace.system_prompt,
      capabilities: demoCapabilities.entries
        .map((e) => `${e.kind}:${e.name}@${e.winningLayer}`)
        .join(', '),
      memory: frozenRecall.entries
        .map((m) => `[${m.category}:v${m.version}] ${m.content}`)
        .join('\n'),
    });
    const runnerInfo = runnerSupervisor.ensureRunner(sessionId, promptBundle.bundleHash);

    const assembled = assemblePromptWithBudget({
      systemPrompt: promptBundle.renderedText,
      memories,
      history: historyBefore,
      userInput,
      tokenBudget: body.tokenBudget ?? PROMPT_TOKEN_BUDGET,
    });

    const candidate = rateLimitRouter.select();
    broadcast({
      type: 'turn.started',
      sessionId,
      turnId,
      budgetStats: assembled.stats,
      queue: groupQueue.getSnapshot(),
      runner: runnerInfo,
      selectedModel: candidate,
    });

    const streamRes = await llmClient.streamChat({
      messages: assembled.messages,
      onDelta: (chunk) => {
        broadcast({ type: 'turn.delta', sessionId, turnId, delta: chunk });
      },
    });
    const modelStreamMs = Date.now() - startedAt;

    const assistantMsg = db.appendMessage({
      id: `msg_${crypto.randomUUID().slice(0, 8)}`,
      session_id: sessionId,
      role: 'assistant',
      content: streamRes.fullText,
      token_estimate: estimateTokens(streamRes.fullText),
    });

    const trace = telemetryExporter.recordAndExportAsync({
      sessionId,
      turnId,
      model: candidate?.model ?? streamRes.model,
      queueWaitMs,
      modelStreamMs,
      promptTokens: assembled.stats.usedTokens,
      savedTokens: assembled.stats.savedTokens,
      status: 'ok',
      promptBody: userInput,
      responseBody: streamRes.fullText,
      metadata: { engine: runnerInfo.instance.runnerId, runnerRebuilt: runnerInfo.rebuilt },
    });

    broadcast({
      type: 'turn.completed',
      sessionId,
      turnId,
      message: assistantMsg,
      budgetStats: assembled.stats,
      model: streamRes.model,
      mode: streamRes.mode,
      trace,
    });

    return {
      turnId,
      message: assistantMsg,
      budgetStats: assembled.stats,
      model: streamRes.model,
      mode: streamRes.mode,
      trace,
      runner: runnerInfo,
    };
  });

  return c.json(result);
});

// ─── 静态资源与 SPA Fallback（单端口托管 web/dist） ─────────────
app.get('*', (c) => {
  if (c.req.path.startsWith('/api/')) {
    return c.json({ error: 'Not found' }, 404);
  }
  const file = serveStaticOrFallback(c.req.path);
  return new Response(file.body, {
    status: 200,
    headers: { 'Content-Type': file.contentType },
  });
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
  ws.on('close', () => wsClients.delete(ws));
});
