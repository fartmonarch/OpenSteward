import {
  DEMO_AGENT_PROFILES,
  DEMO_APPEARANCE,
  DEMO_BOT_GROUP_MEMBERS,
  DEMO_BOT_GROUP_MESSAGES,
  DEMO_BOT_GROUPS,
  DEMO_GROUPS,
  DEMO_MCP_SERVERS,
  DEMO_MESSAGES,
  DEMO_MODEL_CONFIGS,
  DEMO_SETUP_STATUS,
  DEMO_SKILLS,
  DEMO_TASKS,
  DEMO_USER,
} from './mockData';
import type { Message } from '../stores/chat';
import type { GroupInfo } from '../types';

type DemoWs = MockWebSocket;
const openSockets = new Set<DemoWs>();

const groupsState: Record<string, GroupInfo> = structuredClone(DEMO_GROUPS);
const messagesState: Record<string, Message[]> = structuredClone(DEMO_MESSAGES);
const botGroupsState = structuredClone(DEMO_BOT_GROUPS);
const botGroupMembersState = structuredClone(DEMO_BOT_GROUP_MEMBERS);
const botGroupMessagesState = structuredClone(DEMO_BOT_GROUP_MESSAGES);
const tasksState = structuredClone(DEMO_TASKS);
const skillsState = structuredClone(DEMO_SKILLS);
const mcpState = structuredClone(DEMO_MCP_SERVERS);
const profilesState = structuredClone(DEMO_AGENT_PROFILES);

function broadcast(payload: Record<string, unknown>) {
  const data = JSON.stringify(payload);
  for (const sock of openSockets) {
    sock.dispatchServerMessage(data);
  }
}

class MockWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;

  readyState = MockWebSocket.CONNECTING;
  url: string;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    openSockets.add(this);
    setTimeout(() => {
      if (this.readyState !== MockWebSocket.CONNECTING) return;
      this.readyState = MockWebSocket.OPEN;
      this.onopen?.(new Event('open'));
      this.dispatchServerMessage(
        JSON.stringify({
          type: 'active_run_snapshot',
          runs: [],
          activeChatJids: [],
        }),
      );
    }, 30);
  }

  dispatchServerMessage(data: string) {
    if (this.readyState !== MockWebSocket.OPEN) return;
    this.onmessage?.(new MessageEvent('message', { data }));
  }

  send(raw: string) {
    try {
      const msg = JSON.parse(raw);
      if (msg?.type === 'ping') {
        this.dispatchServerMessage(JSON.stringify({ type: 'pong' }));
      }
    } catch {
      // ignore malformed demo frames
    }
  }

  close() {
    if (this.readyState === MockWebSocket.CLOSED) return;
    this.readyState = MockWebSocket.CLOSED;
    openSockets.delete(this);
    this.onclose?.(new CloseEvent('close', { code: 1000, reason: 'closed' }));
  }

  addEventListener() {}
  removeEventListener() {}
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function simulateStreamingReply(chatJid: string, userText: string) {
  const group = groupsState[chatJid];
  const agentName = group?.agent_profile_name ?? '小管家';
  const agentId = group?.agent_profile_id ?? 'steward-main';
  const runId = `demo-run-${Date.now()}`;
  const replyId = `msg-demo-${Date.now()}`;
  const replyText = [
    `收到你的消息：「${userText.slice(0, 60)}${userText.length > 60 ? '…' : ''}」`,
    '',
    `> 当前处于 **OpenSteward 静态演示模式**（浏览器内存模拟，未消耗真实后端 API）。`,
    '',
    `如果是在生产环境（如 \`steward.fartmonarch.xyz\`），这条请求会经过：`,
    `1. **控制面鉴权与落库**：写入 \`messages\` 并绑定 Durable Turn 状态。`,
    `2. **执行内核调度**：按六层优先级装配 Skill 与 MCP，启动 \`agent-runner\`。`,
    `3. **流式事件回传**：校验完整 SSE 结束标志后推进消息状态并推送 WebSocket。`,
    '',
    `你还可以继续在左侧切换 **Steward 团队、群聊协作、记忆治理、目标与任务、能力库与用量分析** 体验完整原版界面。`,
  ].join('\n');

  broadcast({
    type: 'run_started',
    chatJid,
    runId,
    timestamp: new Date().toISOString(),
  });
  broadcast({
    type: 'runner_state',
    chatJid,
    state: 'running',
  });

  const chunks = replyText.match(/[\s\S]{1,8}/g) ?? [replyText];
  let idx = 0;

  const tick = () => {
    if (idx < chunks.length) {
      const delta = chunks[idx++];
      broadcast({
        type: 'stream_event',
        chatJid,
        runId,
        event: {
          eventType: 'text_delta',
          text: delta,
        },
      });
      setTimeout(tick, 22);
      return;
    }

    const botMsg: Message = {
      id: replyId,
      chat_jid: chatJid,
      sender: agentId,
      sender_name: agentName,
      content: replyText,
      timestamp: new Date().toISOString(),
      is_from_me: true,
      source_kind: 'sdk_final',
      finalization_reason: 'completed',
    };
    messagesState[chatJid] = [...(messagesState[chatJid] ?? []), botMsg];
    if (groupsState[chatJid]) {
      groupsState[chatJid].lastMessage = `收到你的消息：「${userText.slice(0, 24)}」`;
      groupsState[chatJid].lastMessageTime = botMsg.timestamp;
    }

    broadcast({
      type: 'new_message',
      chatJid,
      message: botMsg,
    });
    broadcast({
      type: 'runner_state',
      chatJid,
      state: 'idle',
    });
    broadcast({
      type: 'run_finished',
      chatJid,
      runId,
      status: 'completed',
      timestamp: new Date().toISOString(),
    });
  };

  setTimeout(tick, 180);
}

async function handleApi(url: URL, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const path = url.pathname;
  let body: Record<string, any> = {};
  if (typeof init?.body === 'string' && init.body.trim()) {
    try {
      body = JSON.parse(init.body);
    } catch {
      body = {};
    }
  }

  // Auth & appearance
  if (path === '/api/auth/me') {
    return jsonResponse({
      user: DEMO_USER,
      setupStatus: DEMO_SETUP_STATUS,
      appearance: DEMO_APPEARANCE,
    });
  }
  if (path === '/api/auth/status') {
    return jsonResponse({ initialized: true });
  }
  if (path === '/api/auth/login' || path === '/api/auth/setup') {
    return jsonResponse({
      success: true,
      user: DEMO_USER,
      setupStatus: DEMO_SETUP_STATUS,
      appearance: DEMO_APPEARANCE,
    });
  }
  if (path === '/api/auth/logout') {
    return jsonResponse({ success: true });
  }
  if (path === '/api/config/appearance') {
    return jsonResponse(DEMO_APPEARANCE);
  }
  if (path === '/api/config/system') {
    return jsonResponse({
      appName: 'OpenSteward',
      demoMode: true,
      version: '1.0.0',
    });
  }
  if (path === '/api/config/claude/providers') {
    return jsonResponse({
      providers: DEMO_MODEL_CONFIGS,
      defaultProviderId: 'model-deepseek-chat',
    });
  }

  // Status & overview
  if (path === '/api/status') {
    return jsonResponse({
      status: 'ok',
      version: '1.0.0',
      mode: 'demo',
      uptime: 86400,
    });
  }
  if (path === '/api/team-overview') {
    const nowIso = new Date().toISOString();
    return jsonResponse({
      goals: [
        {
          id: 'goal-arch-review',
          objective: '完成 OpenSteward v1.0 核心运行时稳定性验证与双轨部署',
          status: 'active',
          updated_at: nowIso,
          group_id: 'bg-arch-squad',
          budget_used_runs: 6,
          budget_max_runs: 20,
          participants: [
            {
              profile_id: 'steward-main',
              name: '小管家',
              avatar_emoji: '🤖',
              avatar_color: '#1456f0',
              avatar_shape: 'rounded',
              status: 'idle',
              last_active: nowIso,
            },
            {
              profile_id: 'steward-code',
              name: '代码审查官',
              avatar_emoji: '🛡️',
              avatar_color: '#0f766e',
              avatar_shape: 'rounded',
              status: 'idle',
              last_active: nowIso,
            },
            {
              profile_id: 'steward-ops',
              name: '运维守卫者',
              avatar_emoji: '⚙️',
              avatar_color: '#d97706',
              avatar_shape: 'rounded',
              status: 'idle',
              last_active: nowIso,
            },
          ],
        },
      ],
      groups: [
        {
          id: 'bg-arch-squad',
          name: '核心架构评审群',
          updated_at: nowIso,
          active_tasks: 1,
        },
      ],
      attention: [
        {
          key: 'demo-att-1',
          bot: {
            profile_id: 'steward-ops',
            name: '运维守卫者',
            avatar_emoji: '⚙️',
            avatar_color: '#d97706',
            avatar_shape: 'rounded',
          },
          kind: 'goal_review',
          title: '静态演示环境已完成上线验收',
          summary: '点击左侧任意 Steward 可直接体验完整原版对话与 Markdown 渲染。',
          href: '/chat/home?bot=steward-main',
        },
      ],
      activity: {
        'steward-main': {
          bot: {
            profile_id: 'steward-main',
            name: '小管家',
            avatar_emoji: '🤖',
            avatar_color: '#1456f0',
            avatar_shape: 'rounded',
          },
          status: 'idle',
          task: '待命 · 可随时委派新目标',
          last_active: nowIso,
          bot_name: '小管家',
          group_id: 'bg-arch-squad',
          goal_id: 'goal-arch-review',
        },
        'steward-code': {
          bot: {
            profile_id: 'steward-code',
            name: '代码审查官',
            avatar_emoji: '🛡️',
            avatar_color: '#0f766e',
            avatar_shape: 'rounded',
          },
          status: 'idle',
          task: '已完成 plugin-importer EPERM 重试补丁核查',
          last_active: nowIso,
          bot_name: '代码审查官',
          group_id: 'bg-arch-squad',
          goal_id: 'goal-arch-review',
        },
        'steward-research': {
          bot: {
            profile_id: 'steward-research',
            name: '产品研究员',
            avatar_emoji: '🧭',
            avatar_color: '#7c3aed',
            avatar_shape: 'rounded',
          },
          status: 'idle',
          task: '已整理双轨部署方案对比表',
          last_active: nowIso,
          bot_name: '产品研究员',
        },
        'steward-ops': {
          bot: {
            profile_id: 'steward-ops',
            name: '运维守卫者',
            avatar_emoji: '⚙️',
            avatar_color: '#d97706',
            avatar_shape: 'rounded',
          },
          status: 'idle',
          task: '最近一次增量 rsync 部署成功（4m18s）',
          last_active: nowIso,
          bot_name: '运维守卫者',
          group_id: 'bg-arch-squad',
          goal_id: 'goal-arch-review',
        },
      },
    });
  }

  // Agent profiles
  if (path === '/api/agent-profiles') {
    return jsonResponse({
      profiles: profilesState,
      modelConfigs: DEMO_MODEL_CONFIGS,
      defaultModelConfigId: 'model-deepseek-chat',
    });
  }
  if (path.startsWith('/api/agent-profiles/')) {
    const id = decodeURIComponent(path.split('/')[3] ?? '');
    const profile = profilesState.find((p) => p.id === id) ?? profilesState[0];
    if (path.endsWith('/chat-entry')) {
      const preferredJid = url.searchParams.get('workspace_jid') ?? '';
      const entry =
        (preferredJid && groupsState[preferredJid]
          ? [preferredJid, groupsState[preferredJid]] as const
          : undefined) ??
        Object.entries(groupsState).find(
          ([, g]) => g.agent_profile_id === profile.id,
        ) ??
        Object.entries(groupsState)[0];
      return jsonResponse({
        destination: entry
          ? {
              owner_user_id: DEMO_USER.id,
              workspace_jid: entry[0],
              folder: entry[1].folder,
              profile_id: profile.id,
              session_kind: 'workspace_main',
            }
          : null,
      });
    }
    if (path.endsWith('/versions')) {
      return jsonResponse({ versions: [] });
    }
    if (path.endsWith('/governance')) {
      const boundWorkspaces = Object.entries(groupsState)
        .filter(([, g]) => g.agent_profile_id === profile.id)
        .map(([jid, g]) => ({
          jid,
          name: g.name,
          folder: g.folder,
          is_home: !!g.is_home,
          execution_mode: g.execution_mode ?? 'host',
          added_at: g.added_at,
          runtime_sessions: [],
        }));
      return jsonResponse({
        profile,
        workspaces: boundWorkspaces,
        channel_mounts: [],
        runtime_cleanup_pending: false,
      });
    }
    return jsonResponse({ profile });
  }

  // Groups & messages
  if (path === '/api/groups') {
    return jsonResponse({
      groups: groupsState,
      admin_host_only_mode: true,
    });
  }
  const msgMatch = path.match(/^\/api\/groups\/([^/]+)\/messages$/);
  if (msgMatch) {
    const jid = decodeURIComponent(msgMatch[1]);
    if (method === 'GET') {
      return jsonResponse({
        messages: messagesState[jid] ?? [],
        hasMore: false,
      });
    }
    if (method === 'POST') {
      const content = String(body.content ?? '');
      const userMsg: Message = {
        id: `msg-user-${Date.now()}`,
        chat_jid: jid,
        sender: DEMO_USER.id,
        sender_name: DEMO_USER.display_name,
        content,
        timestamp: new Date().toISOString(),
        is_from_me: false,
      };
      messagesState[jid] = [...(messagesState[jid] ?? []), userMsg];
      simulateStreamingReply(jid, content);
      return jsonResponse({ success: true, message: userMsg });
    }
  }
  if (path === '/api/messages' && method === 'POST') {
    const jid = String(body.chatJid ?? body.chat_jid ?? 'web:home');
    const content = String(body.content ?? '');
    const userMsg: Message = {
      id: `msg-user-${Date.now()}`,
      chat_jid: jid,
      sender: DEMO_USER.id,
      sender_name: DEMO_USER.display_name,
      content,
      timestamp: new Date().toISOString(),
      is_from_me: false,
    };
    messagesState[jid] = [...(messagesState[jid] ?? []), userMsg];
    simulateStreamingReply(jid, content);
    return jsonResponse({ success: true, message: userMsg });
  }
  if (path.match(/^\/api\/groups\/([^/]+)\/agents$/)) {
    return jsonResponse({ agents: [] });
  }
  if (path.match(/^\/api\/groups\/([^/]+)\/files$/)) {
    return jsonResponse({ files: [] });
  }
  if (path.match(/^\/api\/groups\/([^/]+)\/runs/)) {
    return jsonResponse({ runs: [], activeRuns: [] });
  }
  if (path.match(/^\/api\/groups\/([^/]+)\/queue/)) {
    return jsonResponse({ queue: [] });
  }

  // Bot groups
  if (path === '/api/bot-groups/availability') {
    return jsonResponse({ available: true });
  }
  if (path === '/api/bot-groups/options') {
    return jsonResponse({
      profiles: profilesState.map((p) => ({
        id: p.id,
        name: p.name,
        is_default: p.is_default ? 1 : 0,
      })),
      workspaces: Object.entries(groupsState).map(([jid, g]) => ({
        jid,
        name: g.name,
        profile_id: g.agent_profile_id ?? 'steward-main',
      })),
    });
  }
  if (path === '/api/bot-groups') {
    return jsonResponse({ groups: botGroupsState });
  }
  const bgMatch = path.match(/^\/api\/bot-groups\/([^/]+)$/);
  if (bgMatch) {
    const groupId = decodeURIComponent(bgMatch[1]);
    const group =
      botGroupsState.find((g) => g.id === groupId) ?? botGroupsState[0];
    if (group) {
      const members = botGroupMembersState[group.id] ?? [];
      const membership =
        members.find((m) => m.subject_id === DEMO_USER.id) ?? members[0];
      const messages = botGroupMessagesState[group.id] ?? [];
      return jsonResponse({
        epoch: 'demo-epoch-1',
        group,
        membership,
        revision: group.revision,
        last_seq: group.last_seq,
        messages,
        has_more: false,
        discussion: {
          member_inbox_available: false,
          settings: null,
          run: null,
          awaiting: [],
          member_tasks: [],
          work: [],
        },
        handoffs: [],
        members,
      });
    }
  }
  const bgMsgMatch = path.match(/^\/api\/bot-groups\/([^/]+)\/messages$/);
  if (bgMsgMatch && method === 'POST') {
    const groupId = decodeURIComponent(bgMsgMatch[1]);
    const group = botGroupsState.find((g) => g.id === groupId);
    if (group) {
      const content = String(body.content ?? '');
      const seq = group.last_seq + 1;
      const nowIso = new Date().toISOString();
      const userMsg = {
        id: `bgmsg-user-${Date.now()}`,
        group_id: groupId,
        seq,
        kind: 'user_message',
        message_type: 'conversation',
        author_kind: 'user',
        author_id: DEMO_USER.id,
        author_name: DEMO_USER.display_name,
        content,
        mentions: [],
        source: {},
        created_at: nowIso,
      };
      group.last_seq = seq;
      group.revision = seq;
      group.message_count = seq;
      group.updated_at = nowIso;
      botGroupMessagesState[groupId] = [
        ...(botGroupMessagesState[groupId] ?? []),
        userMsg,
      ];
      broadcast({
        type: 'bot_group_update',
        groupId,
        epoch: 'demo-epoch-1',
        operation: 'post_message',
      });
      setTimeout(() => {
        const replySeq = group.last_seq + 1;
        const replyIso = new Date().toISOString();
        const replyMsg = {
          id: `bgmsg-bot-${Date.now()}`,
          group_id: groupId,
          seq: replySeq,
          kind: 'user_message',
          message_type: 'conversation',
          author_kind: 'bot',
          author_id: 'steward-main',
          author_name: '小管家',
          content: `收到你在群聊里的发言：「${content.slice(0, 60)}${content.length > 60 ? '…' : ''}」\n\n> 当前为 **静态演示模式**，群聊消息仅保存在浏览器内存中。在生产环境里，我会按版本化结构协议拆解任务并调度群内专职 Steward 协作推进。`,
          mentions: [],
          source: {},
          created_at: replyIso,
        };
        group.last_seq = replySeq;
        group.revision = replySeq;
        group.message_count = replySeq;
        group.updated_at = replyIso;
        botGroupMessagesState[groupId] = [
          ...(botGroupMessagesState[groupId] ?? []),
          replyMsg,
        ];
        broadcast({
          type: 'bot_group_update',
          groupId,
          epoch: 'demo-epoch-1',
          operation: 'post_message',
        });
      }, 450);
      return jsonResponse({
        request_id: String(body.request_id ?? `demo-req-${Date.now()}`),
        group_id: groupId,
        operation: 'post_message',
        revision: group.revision,
        seq: userMsg.seq,
        message_id: userMsg.id,
        replayed: false,
      });
    }
  }

  // Tasks & goals
  if (path === '/api/tasks') {
    return jsonResponse({
      tasks: tasksState,
      groupNames: Object.fromEntries(
        Object.entries(groupsState).map(([jid, g]) => [jid, g.name]),
      ),
    });
  }
  if (path === '/api/tasks/attention') {
    return jsonResponse({ items: [], runs: [], total: 0 });
  }
  if (path === '/api/goals/availability') {
    return jsonResponse({ available: true });
  }
  if (path === '/api/goals/team-options') {
    return jsonResponse({
      teams: [
        {
          group_id: 'bg-arch-squad',
          name: '核心架构评审群',
          workspace_jid: 'web:home',
          chief_profile_id: 'steward-main',
          runtime: 'node-durable',
          bots: profilesState.map((p, i) => ({
            member_id: `m-${i + 1}`,
            profile_id: p.id,
            name: p.name,
            capabilities: ['chat', 'review', 'plan'],
          })),
        },
      ],
    });
  }
  if (path === '/api/goals' || path === '/api/github-goals') {
    return jsonResponse({ goals: [] });
  }

  // Capabilities
  if (path === '/api/skills') {
    return jsonResponse({ skills: skillsState });
  }
  if (path === '/api/mcp-servers') {
    return jsonResponse({ servers: mcpState });
  }
  if (path === '/api/plugins') {
    return jsonResponse({ plugins: [], marketplaces: [] });
  }

  // Workspaces & memory
  if (path === '/api/workspaces') {
    return jsonResponse({
      workspaces: Object.entries(groupsState).map(([jid, g]) => ({
        jid,
        ...g,
      })),
    });
  }
  if (path.includes('/memory')) {
    return jsonResponse({ items: [], total: 0, memories: [] });
  }

  // Billing & usage
  if (path.startsWith('/api/usage')) {
    return jsonResponse({
      users: [],
      summary: {
        totalInputTokens: 128400,
        totalOutputTokens: 46200,
        totalCostUsd: 0.42,
        totalRequests: 38,
      },
      daily: [],
      byModel: [],
    });
  }
  if (path.startsWith('/api/billing')) {
    return jsonResponse({
      enabled: false,
      plans: [],
      access: { allowed: true },
      balance: 0,
      quota: { used: 38, limit: 10000 },
    });
  }

  // Safe fallbacks
  if (method === 'GET') {
    return jsonResponse({});
  }
  return jsonResponse({ success: true });
}

function mountDemoBadge() {
  if (document.getElementById('opensteward-demo-badge')) return;
  const badge = document.createElement('div');
  badge.id = 'opensteward-demo-badge';
  badge.textContent = '静态演示版 · 本地模拟数据';
  Object.assign(badge.style, {
    position: 'fixed',
    right: '14px',
    bottom: '14px',
    zIndex: '9999',
    padding: '5px 10px',
    borderRadius: '999px',
    fontSize: '11px',
    fontWeight: '600',
    letterSpacing: '0.02em',
    color: '#1456f0',
    background: 'rgba(255,255,255,0.92)',
    border: '1px solid rgba(20,86,240,0.22)',
    boxShadow: '0 4px 16px rgba(15,23,42,0.08)',
    backdropFilter: 'blur(8px)',
    pointerEvents: 'none',
  });
  document.body.appendChild(badge);
}

export function installDemoRuntime() {
  if (typeof window === 'undefined') return;
  if ((window as { __OPENSTEWARD_DEMO_INSTALLED__?: boolean }).__OPENSTEWARD_DEMO_INSTALLED__) {
    return;
  }
  (window as { __OPENSTEWARD_DEMO_INSTALLED__?: boolean }).__OPENSTEWARD_DEMO_INSTALLED__ = true;

  // 如果用户访问 /mobile，引导到真实前端的主入口（真实 web/ 本身就是完整的移动端响应式 PWA）
  if (window.location.pathname === '/mobile') {
    window.history.replaceState(null, '', '/');
  }

  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    const url = new URL(rawUrl, window.location.origin);
    if (url.pathname.startsWith('/api/')) {
      return handleApi(url, init);
    }
    return originalFetch(input, init);
  };

  // Override index.html auth prewarm so AuthGuard passes immediately without hitting any network API.
  (window as { __authPrewarm?: Promise<Response | null> }).__authPrewarm =
    Promise.resolve(
      jsonResponse({
        user: DEMO_USER,
        setupStatus: DEMO_SETUP_STATUS,
        appearance: DEMO_APPEARANCE,
      }),
    );

  // Intercept WebSocket connections to /ws
  const OriginalWebSocket = window.WebSocket;
  window.WebSocket = function (url: string | URL, protocols?: string | string[]) {
    const href = String(url);
    if (href.includes('/ws')) {
      return new MockWebSocket(href) as unknown as WebSocket;
    }
    return new OriginalWebSocket(url, protocols);
  } as unknown as typeof WebSocket;

  if (document.body) {
    mountDemoBadge();
  } else {
    window.addEventListener('DOMContentLoaded', mountDemoBadge, { once: true });
  }
}
