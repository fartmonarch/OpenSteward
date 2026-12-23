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
      model_configs: DEMO_MODEL_CONFIGS,
      default_model_config_id: 'model-deepseek-chat',
    });
  }
  if (path.startsWith('/api/agent-profiles/')) {
    const id = decodeURIComponent(path.split('/')[3] ?? '');
    const profile = profilesState.find((p) => p.id === id) ?? profilesState[0];
    if (path.endsWith('/chat-entry')) {
      const preferredJid = url.searchParams.get('workspace_jid') ?? '';
      const entry =
        (preferredJid && groupsState[preferredJid]
          ? ([preferredJid, groupsState[preferredJid]] as const)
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
    if (path.endsWith('/versions') || path.endsWith('/prompt-versions')) {
      return jsonResponse({ versions: [] });
    }
    if (path.endsWith('/workspaces') || path.endsWith('/governance')) {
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
    if (path.includes('capability')) {
      const firstWs = Object.entries(groupsState).find(
        ([, g]) => g.agent_profile_id === profile.id,
      );
      return jsonResponse({
        workspace: firstWs
          ? { jid: firstWs[0], name: firstWs[1].name, folder: firstWs[1].folder }
          : null,
        context: {
          source: 'managed',
          claudeMd: false,
          rules: 0,
          nativeConfig: { settingsFiles: [], entries: [] },
        },
        skills: {
          mode: 'inherit',
          host: { mode: 'inherit', ids: [] },
          manifestHash: 'demo-skills-hash',
          entries: skillsState.map((s) => ({
            id: s.id,
            source: 'project',
            overrides: [],
            available: true,
          })),
          conflicts: [],
        },
        mcp: {
          mode: 'inherit',
          manifestHash: 'demo-mcp-hash',
          entries: mcpState.map((m) => ({
            id: m.id,
            source: m.source,
            overrides: [],
            available: true,
          })),
          conflicts: [],
        },
        notes: ['当前为静态演示模式，展示预置能力清单预览。'],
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

function injectDemoTopbarStyles() {
  if (document.getElementById('opensteward-demo-styles')) return;
  const style = document.createElement('style');
  style.id = 'opensteward-demo-styles';
  style.textContent = `
    :root { --demo-bar-h: 34px; }
    #root {
      margin-top: var(--demo-bar-h);
      height: calc(100dvh - var(--demo-bar-h)) !important;
      overflow: hidden;
    }
    .product-shell {
      height: calc(100dvh - var(--demo-bar-h)) !important;
    }
    #opensteward-demo-bar {
      position: fixed;
      top: 0; left: 0; right: 0;
      height: var(--demo-bar-h);
      z-index: 9998;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 14px;
      font-size: 12px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: rgba(255, 255, 255, 0.94);
      color: #475569;
      border-bottom: 1px solid #e2e8f0;
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
      user-select: none;
    }
    html.dark #opensteward-demo-bar {
      background: rgba(15, 23, 42, 0.94);
      color: #cbd5e1;
      border-bottom-color: #1e293b;
    }
    #opensteward-demo-bar .os-demo-group {
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: 0;
    }
    #opensteward-demo-bar .os-demo-dot {
      width: 7px; height: 7px; border-radius: 999px;
      background: #10b981;
      box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.16);
      display: inline-block;
      margin-right: 6px;
      flex-shrink: 0;
    }
    #opensteward-demo-bar .os-demo-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 3px 8px;
      border-radius: 6px;
      border: 1px solid transparent;
      background: transparent;
      color: inherit;
      font-size: 12px;
      cursor: pointer;
      white-space: nowrap;
      transition: background 150ms ease, color 150ms ease, border-color 150ms ease;
    }
    #opensteward-demo-bar .os-demo-btn:hover {
      background: rgba(15, 23, 42, 0.06);
      color: #0f172a;
    }
    html.dark #opensteward-demo-bar .os-demo-btn:hover {
      background: rgba(255, 255, 255, 0.08);
      color: #f8fafc;
    }
    #opensteward-demo-bar .os-demo-status {
      display: inline-flex;
      align-items: center;
      white-space: nowrap;
      font-weight: 500;
      color: #0f172a;
    }
    html.dark #opensteward-demo-bar .os-demo-status { color: #f1f5f9; }
    @media (max-width: 640px) {
      #opensteward-demo-bar .os-hide-sm { display: none; }
      #opensteward-demo-bar { padding: 0 8px; font-size: 11px; }
    }
    #opensteward-arch-modal {
      position: fixed; inset: 0; z-index: 10000;
      background: rgba(15, 23, 42, 0.45);
      display: flex; align-items: center; justify-content: center;
      padding: 16px;
      backdrop-filter: blur(4px);
    }
    #opensteward-arch-modal .os-modal-card {
      width: 100%; max-width: 680px; max-height: 84vh; overflow-y: auto;
      background: #ffffff; color: #0f172a;
      border-radius: 14px; border: 1px solid #e2e8f0;
      box-shadow: 0 24px 60px rgba(15, 23, 42, 0.22);
      padding: 20px 24px;
    }
    html.dark #opensteward-arch-modal .os-modal-card {
      background: #0f172a; color: #e2e8f0; border-color: #1e293b;
    }
    #opensteward-arch-modal h3 { margin: 0 0 6px; font-size: 16px; font-weight: 700; }
    #opensteward-arch-modal p { margin: 0 0 12px; font-size: 13px; color: #64748b; line-height: 1.55; }
    html.dark #opensteward-arch-modal p { color: #94a3b8; }
    #opensteward-arch-modal .os-grid {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
      gap: 10px; margin: 12px 0 16px;
    }
    #opensteward-arch-modal .os-box {
      padding: 12px; border-radius: 10px;
      background: #f8fafc; border: 1px solid #e2e8f0;
      font-size: 12px; line-height: 1.5;
    }
    html.dark #opensteward-arch-modal .os-box {
      background: #1e293b; border-color: #334155;
    }
    #opensteward-arch-modal .os-box strong { display: block; margin-bottom: 4px; font-size: 13px; }
    #opensteward-arch-modal .os-close {
      padding: 6px 12px; border-radius: 8px;
      border: 1px solid #cbd5e1; background: transparent;
      color: inherit; font-size: 12px; cursor: pointer;
    }
  `;
  document.head.appendChild(style);
}

function openArchitectureModal() {
  if (document.getElementById('opensteward-arch-modal')) return;
  const overlay = document.createElement('div');
  overlay.id = 'opensteward-arch-modal';
  overlay.innerHTML = `
    <div class="os-modal-card" role="dialog" aria-modal="true" aria-label="OpenSteward 架构与状态机">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:12px;">
        <div>
          <h3>OpenSteward · 架构与核心状态机</h3>
          <p>当前为静态演示版（浏览器内存模拟，复用 100% 原版 web/ 前端）。生产版运行于腾讯云 2H4G（PM2 + Caddy + SQLite）。</p>
        </div>
        <button class="os-close" id="os-arch-close" type="button">关闭</button>
      </div>
      <div class="os-grid">
        <div class="os-box">
          <strong>1. 客户端层 (web/ + electron/)</strong>
          React 19 + Tailwind v4 + shadcn/ui，桌面三栏工作台与移动端 PWA，通过 WebSocket 接收流式事件。
        </div>
        <div class="os-box">
          <strong>2. 控制面层 (src/)</strong>
          Node.js 24 + Hono + node:sqlite，负责鉴权、多 Steward 调度、Memory v2、任务调度与渠道可靠性对账。
        </div>
        <div class="os-box">
          <strong>3. 执行面层 (agent-runner/)</strong>
          独立进程运行 Pi / Claude Agent Runtime，按六层固定优先级装配 Skill 与 MCP。
        </div>
      </div>
      <div class="os-box" style="margin-bottom:10px;">
        <strong>核心状态机与防故障护栏</strong>
        <ul style="margin:6px 0 0;padding-left:18px;">
          <li><strong>长任务断连恢复</strong>：SSE 结束标志校验 → 工具按只读 / 幂等 / 需回执写入 / 不确定态四级恢复，超时无回执一律冻结待人工核对。</li>
          <li><strong>多角色群聊编排</strong>：版本化结构协议分离正文与调度动作，限制异步委派白名单与步数上限，审批挂起自动让出发言槽位。</li>
          <li><strong>记忆治理与隔离</strong>：事实/决策/经验/待办四类结构化建模，跨工作区授权绑定「条目 ID + 版本号」，修订即刻失效防污染。</li>
        </ul>
      </div>
      <div class="os-box">
        <strong>双轨部署与 CI/CD</strong>
        生产版通过 GitHub Actions 增量 <code>rsync -azc</code> 部署至腾讯云（耗时 <code>22m35s → 4m18s</code>），演示版通过 Vercel 自动构建 <code>VITE_DEMO_MODE=true</code> 静态包。
      </div>
    </div>
  `;
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay || (e.target as HTMLElement).id === 'os-arch-close') {
      overlay.remove();
    }
  });
  document.body.appendChild(overlay);
}

function mountDemoBadge() {
  if (document.getElementById('opensteward-demo-bar')) return;
  injectDemoTopbarStyles();

  const bar = document.createElement('div');
  bar.id = 'opensteward-demo-bar';

  const isDark = document.documentElement.classList.contains('dark');
  bar.innerHTML = `
    <div class="os-demo-group">
      <span class="os-demo-status"><span class="os-demo-dot"></span>静态演示版 · 本地模拟</span>
      <button class="os-demo-btn os-hide-sm" type="button" id="os-demo-usage">用量 (38 次)</button>
    </div>
    <div class="os-demo-group">
      <button class="os-demo-btn" type="button" id="os-demo-arch">架构与状态机</button>
      <button class="os-demo-btn os-hide-sm" type="button" id="os-demo-theme">${isDark ? '浅色' : '深色'}</button>
      <button class="os-demo-btn" type="button" id="os-demo-reset">重置演示</button>
    </div>
  `;

  document.body.appendChild(bar);

  bar.querySelector('#os-demo-usage')?.addEventListener('click', () => {
    window.history.pushState({}, '', '/usage');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  bar.querySelector('#os-demo-arch')?.addEventListener('click', openArchitectureModal);
  bar.querySelector('#os-demo-theme')?.addEventListener('click', (e) => {
    const nextDark = !document.documentElement.classList.contains('dark');
    document.documentElement.classList.toggle('dark', nextDark);
    try {
      localStorage.setItem('miniclaw-theme', nextDark ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
    (e.currentTarget as HTMLButtonElement).textContent = nextDark ? '浅色' : '深色';
  });
  bar.querySelector('#os-demo-reset')?.addEventListener('click', () => {
    window.location.href = '/';
  });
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
