import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  Brain,
  CheckCircle2,
  Cpu,
  Layers,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Users,
  XCircle,
} from 'lucide-react';

type TabKey = 'chat' | 'groups' | 'capabilities' | 'memory' | 'approvals' | 'observability';

interface SessionItem {
  id: string;
  title: string;
  updated_at: string;
}

interface ChatMsg {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  meta?: string;
}

const NAV_ITEMS: Array<{ key: TabKey; label: string; icon: typeof MessageSquare; badge?: string }> = [
  { key: 'chat', label: '对话工作台', icon: MessageSquare },
  { key: 'groups', label: '群聊编排', icon: Users, badge: 'v1' },
  { key: 'capabilities', label: '能力装配', icon: Layers, badge: '6L' },
  { key: 'memory', label: '记忆治理', icon: Brain },
  { key: 'approvals', label: '审批与账本', icon: ShieldAlert },
  { key: 'observability', label: '可观测评测', icon: Activity },
];

export default function App() {
  const [tab, setTab] = useState<TabKey>('chat');
  const [wsConnected, setWsConnected] = useState(false);
  const [llmMode, setLlmMode] = useState('mock');
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [activeSessionId, setActiveSessionId] = useState('default-session');
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [streamingTurn, setStreamingTurn] = useState<{ id: string; text: string } | null>(null);
  const [lastBudget, setLastBudget] = useState<Record<string, number> | null>(null);
  const [runtimeStatus, setRuntimeStatus] = useState<any>(null);
  const [contextData, setContextData] = useState<any>(null);
  const [groupData, setGroupData] = useState<any>(null);
  const [capData, setCapData] = useState<any>(null);
  const [memData, setMemData] = useState<any>({ memories: [], grants: [] });
  const [approvalData, setApprovalData] = useState<any>({ pending: [], recent: [] });
  const [telemetryData, setTelemetryData] = useState<any>(null);
  const [evalReport, setEvalReport] = useState<any>(null);

  const [newMemCat, setNewMemCat] = useState<'fact' | 'decision' | 'lesson' | 'todo'>('decision');
  const [newMemText, setNewMemText] = useState('');
  const [lastHighCall, setLastHighCall] = useState<any>(null);
  const [notice, setNotice] = useState('');
  const msgEndRef = useRef<HTMLDivElement>(null);

  const showNotice = (text: string) => {
    setNotice(text);
    setTimeout(() => setNotice(''), 3500);
  };

  const refreshAll = async () => {
    const [s, r, ctx, grp, cap, mem, app, tel, ev] = await Promise.all([
      fetch('/api/sessions').then((res) => res.json()),
      fetch('/api/runtime/status').then((res) => res.json()),
      fetch('/api/context/budget').then((res) => res.json()),
      fetch('/api/groups/demo').then((res) => res.json()),
      fetch('/api/capabilities').then((res) => res.json()),
      fetch('/api/structured-memories?workspaceId=default').then((res) => res.json()),
      fetch('/api/approvals').then((res) => res.json()),
      fetch('/api/telemetry').then((res) => res.json()),
      fetch('/api/eval/report').then((res) => res.json()),
    ]);
    setSessions(s.sessions ?? []);
    setRuntimeStatus(r);
    setContextData(ctx);
    setGroupData(grp);
    setCapData(cap);
    setMemData(mem);
    setApprovalData(app);
    setTelemetryData(tel);
    setEvalReport(ev);
  };

  const loadMessages = async (sid: string) => {
    const data = await fetch(`/api/sessions/${sid}/messages`).then((r) => r.json());
    setMessages(data.messages ?? []);
  };

  useEffect(() => {
    void refreshAll();
    void loadMessages(activeSessionId);

    const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${protocol}://${location.host}/ws`);
    ws.onopen = () => setWsConnected(true);
    ws.onclose = () => setWsConnected(false);
    ws.onmessage = (ev) => {
      const data = JSON.parse(ev.data);
      if (data.type === 'connected') {
        setLlmMode(data.llmMode);
      } else if (data.type === 'turn.started') {
        setStreamingTurn({ id: data.turnId, text: '' });
        if (data.budgetStats) setLastBudget(data.budgetStats);
      } else if (data.type === 'turn.delta') {
        setStreamingTurn((prev) =>
          prev && prev.id === data.turnId ? { ...prev, text: prev.text + data.delta } : prev,
        );
      } else if (data.type === 'turn.completed') {
        setStreamingTurn(null);
        setMessages((prev) => [
          ...prev,
          {
            id: data.message.id,
            role: 'assistant',
            content: data.message.content,
            meta: `model=${data.model} | used=${data.budgetStats.usedTokens} tok | saved=${data.budgetStats.savedTokens} tok | trace=${data.trace?.traceId ?? '-'}`,
          },
        ]);
        void refreshAll();
      } else if (data.type === 'approval.required' || data.type === 'tool.completed' || data.type === 'approval.rejected') {
        void fetch('/api/approvals')
          .then((r) => r.json())
          .then(setApprovalData);
      }
    };
    return () => ws.close();
  }, []);

  useEffect(() => {
    void loadMessages(activeSessionId);
  }, [activeSessionId]);

  useEffect(() => {
    msgEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingTurn]);

  const sendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const content = input.trim();
    if (!content) return;
    setInput('');
    setMessages((prev) => [...prev, { id: `u_${Date.now()}`, role: 'user', content }]);
    await fetch(`/api/sessions/${activeSessionId}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
    });
  };

  const createSession = async () => {
    const title = `新会话 ${sessions.length + 1}`;
    const res = await fetch('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title }),
    }).then((r) => r.json());
    setSessions((prev) => [res.session, ...prev]);
    setActiveSessionId(res.session.id);
    setTab('chat');
  };

  const simulateLimit = async (scope: 'model' | 'account') => {
    const res = await fetch('/api/runtime/simulate-limit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope }),
    }).then((r) => r.json());
    showNotice(
      scope === 'model'
        ? `单模型限流已冷却，平滑降级至 ${res.snapshot.selected?.model ?? '无可用'}`
        : `账号级限流触发熔断，已切换账号 ${res.snapshot.selected?.accountId ?? '无可用'}`,
    );
    void refreshAll();
  };

  const putScreenshot = async () => {
    const res = await fetch('/api/multimodal/screenshot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }).then((r) => r.json());
    showNotice(`已注入有界内存池: ${res.stored.id} (当前池大小 ${res.stats.entryCount}/${res.stats.maxEntries})`);
    void refreshAll();
  };

  const consumeScreenshot = async () => {
    const firstId = contextData?.screenshotPool?.ids?.[0];
    if (!firstId) return showNotice('内存池为空，请先注入一张截图');
    const res = await fetch('/api/multimodal/consume', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: firstId }),
    }).then((r) => r.json());
    showNotice(`单次消费 ${res.id} 并已擦除 (剩余 ${res.stats.entryCount})`);
    void refreshAll();
  };

  const pendingCount = approvalData?.pending?.length ?? 0;

  return (
    <div className="flex h-screen bg-slate-950 text-slate-100">
      {/* 左侧导航栏（对齐 OpenDot Conversation-first 布局） */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-slate-800 bg-slate-900/80">
        <div className="flex items-center gap-2.5 border-b border-slate-800 px-4 py-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/20 text-sky-400">
            <Bot className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-semibold tracking-tight">OpenSteward</div>
            <div className="text-[11px] text-slate-400">Multi-Agent Runtime</div>
          </div>
        </div>

        <nav className="space-y-1 p-2.5">
          {NAV_ITEMS.map(({ key, label, icon: Icon, badge }) => {
            const active = tab === key;
            return (
              <button
                key={key}
                onClick={() => setTab(key)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition ${
                  active
                    ? 'bg-sky-500/15 font-medium text-sky-300'
                    : 'text-slate-400 hover:bg-slate-800/80 hover:text-slate-200'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4" />
                  {label}
                </span>
                {key === 'approvals' && pendingCount > 0 ? (
                  <span className="rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                    {pendingCount}
                  </span>
                ) : badge ? (
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                    {badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="mt-2 border-t border-slate-800 px-3 pt-3">
          <div className="mb-2 flex items-center justify-between text-xs text-slate-400">
            <span>工作区会话</span>
            <button
              onClick={createSession}
              className="flex items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-200 hover:bg-slate-700"
            >
              <Plus className="h-3 w-3" /> 新建
            </button>
          </div>
          <div className="max-h-48 space-y-1 overflow-y-auto">
            {sessions.map((s) => (
              <button
                key={s.id}
                onClick={() => {
                  setActiveSessionId(s.id);
                  setTab('chat');
                }}
                className={`w-full truncate rounded-md px-2.5 py-1.5 text-left text-xs ${
                  activeSessionId === s.id
                    ? 'bg-slate-800 text-sky-300'
                    : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
                }`}
              >
                {s.title}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-auto border-t border-slate-800 p-3 text-[11px] text-slate-400 space-y-1">
          <div className="flex items-center justify-between">
            <span>WebSocket</span>
            <span className={wsConnected ? 'text-emerald-400' : 'text-rose-400'}>
              {wsConnected ? '● 已连接' : '○ 断开'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>LLM 模式</span>
            <span className="text-sky-300">{llmMode}</span>
          </div>
          <div className="flex items-center justify-between">
            <span>当前模型</span>
            <span className="truncate max-w-[120px] text-slate-200">
              {runtimeStatus?.rateLimiter?.selected?.model ?? '冷却中'}
            </span>
          </div>
        </div>
      </aside>

      {/* 右侧主视图区 */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-800 bg-slate-900/50 px-5">
          <div className="flex items-center gap-3">
            <h1 className="text-sm font-semibold text-slate-100">
              {NAV_ITEMS.find((n) => n.key === tab)?.label}
            </h1>
            {notice && (
              <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-xs text-sky-300">
                {notice}
              </span>
            )}
          </div>
          <button
            onClick={() => void refreshAll()}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-700"
          >
            <RefreshCw className="h-3.5 w-3.5" /> 刷新状态
          </button>
        </header>

        {/* 1. 对话工作台 */}
        {tab === 'chat' && (
          <div className="flex min-h-0 flex-1">
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex-1 space-y-3 overflow-y-auto p-5">
                {messages.length === 0 && !streamingTurn && (
                  <div className="mx-auto mt-16 max-w-md rounded-xl border border-slate-800 bg-slate-900/60 p-6 text-center">
                    <Sparkles className="mx-auto mb-3 h-7 w-7 text-sky-400" />
                    <div className="text-sm font-medium">OpenSteward 运行时已就绪</div>
                    <p className="mt-1 text-xs text-slate-400">
                      发送消息将真实经过 GroupQueue 串行锁、结构化记忆快照冻结、声明式 Prompt 哈希监管与异步 Trace 导出。
                    </p>
                  </div>
                )}
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[78%] rounded-xl px-4 py-2.5 text-sm leading-relaxed ${
                        m.role === 'user'
                          ? 'bg-sky-600 text-white'
                          : 'border border-slate-800 bg-slate-900 text-slate-200'
                      }`}
                    >
                      <div className="whitespace-pre-wrap">{m.content}</div>
                      {m.meta && (
                        <div className="mt-1.5 border-t border-slate-800/80 pt-1 text-[10px] font-mono text-slate-400">
                          {m.meta}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
                {streamingTurn && (
                  <div className="flex justify-start">
                    <div className="max-w-[78%] rounded-xl border border-sky-500/40 bg-slate-900 px-4 py-2.5 text-sm leading-relaxed text-slate-200">
                      {streamingTurn.text || '正在思考...'}
                    </div>
                  </div>
                )}
                <div ref={msgEndRef} />
              </div>

              <form
                onSubmit={sendChat}
                className="flex gap-2 border-t border-slate-800 bg-slate-900/60 p-3.5"
              >
                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder="输入消息，测试流式对话与上下文预算治理..."
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-slate-100 outline-none focus:border-sky-500"
                />
                <button
                  type="submit"
                  className="flex items-center gap-1.5 rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-500"
                >
                  <Send className="h-4 w-4" /> 发送
                </button>
              </form>
            </div>

            {/* 右侧实时运行时面板 */}
            <aside className="w-72 shrink-0 space-y-3 overflow-y-auto border-l border-slate-800 bg-slate-900/40 p-4 text-xs">
              <div className="rounded-lg border border-slate-800 bg-slate-900 p-3 space-y-2">
                <div className="flex items-center gap-1.5 font-semibold text-slate-200">
                  <Cpu className="h-3.5 w-3.5 text-sky-400" /> 限流与降级路由
                </div>
                <div className="text-slate-400">
                  当前选中：<span className="text-emerald-300 font-mono">{runtimeStatus?.rateLimiter?.selected?.accountId} / {runtimeStatus?.rateLimiter?.selected?.model}</span>
                </div>
                <div className="text-slate-400">
                  Runner 重建次数：<span className="text-slate-100">{runtimeStatus?.rebuildCount ?? 0}</span>
                </div>
                <div className="flex gap-1.5 pt-1">
                  <button
                    onClick={() => void simulateLimit('model')}
                    className="flex-1 rounded bg-amber-600/80 px-2 py-1 text-[11px] text-white hover:bg-amber-500"
                  >
                    模拟单模型429
                  </button>
                  <button
                    onClick={() => void simulateLimit('account')}
                    className="flex-1 rounded bg-rose-600/80 px-2 py-1 text-[11px] text-white hover:bg-rose-500"
                  >
                    模拟账号401
                  </button>
                </div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-slate-900 p-3 space-y-1.5">
                <div className="font-semibold text-slate-200">上下文预算与哈希</div>
                <div className="font-mono text-[10px] text-slate-400 break-all">
                  bundleHash: {contextData?.bundleHash?.slice(0, 16) ?? '-'}…
                </div>
                <div>
                  窗口占比：<span className="text-sky-300">{((contextData?.budgetCheck?.overheadRatio ?? 0) * 100).toFixed(1)}%</span>
                  <span className="ml-2 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                    {contextData?.budgetCheck?.status ?? 'ok'}
                  </span>
                </div>
                {lastBudget && (
                  <div className="text-slate-400">
                    上轮裁剪节省：<span className="text-emerald-300">{lastBudget.savedTokens} tokens</span>
                  </div>
                )}
              </div>

              <div className="rounded-lg border border-slate-800 bg-slate-900 p-3 space-y-2">
                <div className="font-semibold text-slate-200">多模态有界截图池</div>
                <div className="text-slate-400">
                  当前占用：{contextData?.screenshotPool?.entryCount ?? 0} / {contextData?.screenshotPool?.maxEntries ?? 8} 张
                </div>
                <div className="text-[11px] text-slate-400">
                  历史图片归档节省：{contextData?.archivedPreview?.estimatedSavedTokens ?? 0} visual tokens
                </div>
                <div className="flex gap-1.5">
                  <button
                    onClick={() => void putScreenshot()}
                    className="flex-1 rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
                  >
                    注入截图
                  </button>
                  <button
                    onClick={() => void consumeScreenshot()}
                    className="flex-1 rounded bg-sky-700 px-2 py-1 text-[11px] text-white hover:bg-sky-600"
                  >
                    单次消费擦除
                  </button>
                </div>
              </div>
            </aside>
          </div>
        )}

        {/* 2. 多角色群聊编排 */}
        {tab === 'groups' && (
          <div className="flex-1 space-y-4 overflow-y-auto p-6">
            <div className="grid gap-3 md:grid-cols-3">
              {(groupData?.members ?? []).map((m: any) => (
                <div key={m.id} className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">{m.role} ({m.id})</span>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] ${
                      m.status === 'waiting_approval'
                        ? 'bg-amber-500/20 text-amber-300'
                        : m.status === 'speaking'
                        ? 'bg-sky-500/20 text-sky-300'
                        : 'bg-slate-800 text-slate-400'
                    }`}>
                      {m.status}
                    </span>
                  </div>
                  {m.status === 'waiting_approval' && (
                    <button
                      onClick={async () => {
                        await fetch('/api/groups/demo/resolve', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ memberId: m.id, approved: true }),
                        });
                        void refreshAll();
                      }}
                      className="mt-3 rounded bg-emerald-600 px-2.5 py-1 text-xs text-white"
                    >
                      解除审批挂起
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                onClick={async () => {
                  const res = await fetch('/api/groups/demo/dispatch', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      senderId: 'executor',
                      userBody: '执行写文件操作，申请人工审批并让出发言槽',
                      actionType: 'request_approval',
                      reason: 'write_sandbox_file',
                    }),
                  }).then((r) => r.json());
                  showNotice(res.decision.yieldedByApproval ? '已挂起并让出发言槽！' : '已处理');
                  void refreshAll();
                }}
                className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-500"
              >
                模拟成员等审批让槽
              </button>
              <button
                onClick={async () => {
                  const res = await fetch('/api/groups/demo/dispatch', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      senderId: 'planner',
                      userBody: '绕过等待，交棒给审校者继续推进',
                      actionType: 'handoff',
                      targetMemberId: 'reviewer',
                    }),
                  }).then((r) => r.json());
                  showNotice(`当前发言槽: ${res.decision.activeSpeakerId}`);
                  void refreshAll();
                }}
                className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
              >
                Handoff 交给审校者
              </button>
              <button
                onClick={async () => {
                  const res = await fetch('/api/groups/demo/dispatch', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      senderId: 'planner',
                      userBody: '尝试越权委派非白名单工具',
                      actionType: 'delegate_tool',
                      toolName: 'danger_host_shell',
                    }),
                  }).then((r) => r.json());
                  showNotice(res.decision.rejectedReasons?.join('; ') || '已拦截');
                }}
                className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500"
              >
                测试越权委派拦截
              </button>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
              <div className="mb-3 flex items-center justify-between text-xs text-slate-400">
                <span>v1 结构化协议消息流（分离 userBody 与 dispatchActions）</span>
                <span>步数：{groupData?.stepCount ?? 0} / {groupData?.maxSteps ?? 12}</span>
              </div>
              <div className="space-y-2">
                {(groupData?.transcript ?? []).length === 0 && (
                  <div className="text-xs text-slate-500">点击上方按钮模拟多角色协同消息</div>
                )}
                {(groupData?.transcript ?? []).map((t: any) => (
                  <div key={t.step} className="rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs">
                    <div className="flex justify-between text-slate-400">
                      <span>Step #{t.step} · <strong>{t.senderId}</strong></span>
                      <span className="font-mono">protocol={t.protocolVersion}</span>
                    </div>
                    <div className="mt-1 text-slate-200">{t.userBody}</div>
                    <div className="mt-1 font-mono text-[11px] text-sky-400">
                      actions: {JSON.stringify(t.dispatchActions)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 3. 能力装配中心 */}
        {tab === 'capabilities' && (
          <div className="flex-1 space-y-4 overflow-y-auto p-6">
            <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-xs">
              <div className="text-slate-400">生效清单全目录组合哈希（manifestHash）</div>
              <div className="mt-1 font-mono text-sm text-sky-300 break-all">
                {capData?.manifestHash}
              </div>
              <div className="mt-2 text-slate-400">
                固定优先级：builtin → host → project → managed → workspace → plugin
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900 overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-800/70 text-slate-300">
                  <tr>
                    <th className="p-3">类型</th>
                    <th className="p-3">名称</th>
                    <th className="p-3">胜出层级</th>
                    <th className="p-3">覆盖层级</th>
                    <th className="p-3">内容哈希</th>
                    <th className="p-3">容器只读挂载</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {(capData?.entries ?? []).map((e: any) => (
                    <tr key={`${e.kind}:${e.name}`} className="hover:bg-slate-800/30">
                      <td className="p-3 font-mono text-sky-300">{e.kind}</td>
                      <td className="p-3 font-medium">{e.name}</td>
                      <td className="p-3">
                        <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
                          {e.winningLayer}
                        </span>
                      </td>
                      <td className="p-3 text-slate-400">
                        {e.overriddenLayers.length ? e.overriddenLayers.join(', ') : '-'}
                      </td>
                      <td className="p-3 font-mono text-slate-400">{e.contentHash.slice(0, 12)}…</td>
                      <td className="p-3 font-mono text-slate-300">{e.mountTarget} (ro)</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* 4. 记忆治理中心 */}
        {tab === 'memory' && (
          <div className="flex-1 space-y-4 overflow-y-auto p-6">
            <div className="flex gap-2 rounded-xl border border-slate-800 bg-slate-900 p-3">
              <select
                value={newMemCat}
                onChange={(e) => setNewMemCat(e.target.value as any)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs"
              >
                <option value="fact">fact (事实)</option>
                <option value="decision">decision (决策)</option>
                <option value="lesson">lesson (经验)</option>
                <option value="todo">todo (待办)</option>
              </select>
              <input
                value={newMemText}
                onChange={(e) => setNewMemText(e.target.value)}
                placeholder="新增结构化记忆（自动记录来源会话与 v1 版本号）..."
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs outline-none focus:border-sky-500"
              />
              <button
                onClick={async () => {
                  if (!newMemText.trim()) return;
                  await fetch('/api/structured-memories', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ category: newMemCat, content: newMemText.trim() }),
                  });
                  setNewMemText('');
                  void refreshAll();
                }}
                className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
              >
                新增记忆
              </button>
            </div>

            <div className="space-y-2">
              {(memData?.memories ?? []).map((m: any) => (
                <div key={m.id} className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-xs">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-sky-500/15 px-2 py-0.5 font-mono text-sky-300">
                        {m.category}
                      </span>
                      <span className="font-mono text-slate-400">v{m.version}</span>
                      <span className="text-slate-500">source: {m.source_session_id}</span>
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={async () => {
                          await fetch(`/api/structured-memories/${m.id}/grant`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ targetWorkspaceId: 'ws-engineering' }),
                          });
                          showNotice(`已零拷贝授权给 ws-engineering (绑定 v${m.version})`);
                          void refreshAll();
                        }}
                        className="rounded bg-emerald-700/80 px-2 py-1 text-[11px] text-white hover:bg-emerald-600"
                      >
                        授权给工程工作区
                      </button>
                      <button
                        onClick={async () => {
                          const res = await fetch(`/api/structured-memories/${m.id}`, {
                            method: 'PATCH',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                              expectedVersion: m.version,
                              content: `${m.content}（已修订为 v${m.version + 1}）`,
                            }),
                          }).then((r) => r.json());
                          showNotice(`已升级为 v${res.memory?.version}，失效旧授权 ${res.invalidatedGrants ?? 0} 条`);
                          void refreshAll();
                        }}
                        className="rounded bg-amber-600/80 px-2 py-1 text-[11px] text-white hover:bg-amber-500"
                      >
                        修订版本（触发旧授权失效）
                      </button>
                    </div>
                  </div>
                  <div className="mt-2 text-sm text-slate-100">{m.content}</div>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-xs">
              <div className="mb-2 font-semibold text-slate-200">跨工作区授权清单（精确绑定 entryId + version，零副本拷贝）</div>
              {(memData?.grants ?? []).length === 0 ? (
                <div className="text-slate-500">暂无跨工作区授权记录</div>
              ) : (
                <div className="space-y-1.5">
                  {memData.grants.map((g: any) => (
                    <div key={g.id} className="flex items-center justify-between rounded bg-slate-950 px-3 py-2">
                      <span>
                        <strong>{g.target_workspace_id}</strong> ← {g.entry_id} (授权 v{g.granted_version} / 当前 v{g.current_version})
                      </span>
                      <span className={`rounded px-2 py-0.5 font-mono text-[10px] ${
                        g.status === 'active'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-rose-500/20 text-rose-300'
                      }`}>
                        {g.status === 'stale' ? 'stale (需重新确认)' : g.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 5. 审批与账本 */}
        {tab === 'approvals' && (
          <div className="flex-1 space-y-4 overflow-y-auto p-6">
            <div className="flex flex-wrap gap-2">
              <button
                onClick={async () => {
                  const res = await fetch('/api/sessions/default-session/tools/invoke', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ toolName: 'system_status', args: {} }),
                  }).then((r) => r.json());
                  showNotice(`只读工具自动放行: ${res.invocation.status}`);
                  void refreshAll();
                }}
                className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-500"
              >
                触发只读工具（自动放行）
              </button>
              <button
                onClick={async () => {
                  const payload = {
                    turnId: `turn_ui_${Date.now()}`,
                    toolCallId: 'call_write_demo',
                    toolName: 'write_sandbox_file',
                    args: { filename: 'release-note.txt', content: `Approved at ${new Date().toISOString()}` },
                  };
                  setLastHighCall(payload);
                  await fetch('/api/sessions/default-session/tools/invoke', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload),
                  });
                  showNotice('高危写操作已挂起，请下方精确哈希审批');
                  void refreshAll();
                }}
                className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-500"
              >
                触发高危写入（HITL 挂起）
              </button>
              <button
                onClick={async () => {
                  if (!lastHighCall) return showNotice('请先触发一次高危写入');
                  const res = await fetch('/api/sessions/default-session/tools/invoke', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(lastHighCall),
                  }).then((r) => r.json());
                  showNotice(`幂等重放命中=${res.idempotentHit}，未重复执行`);
                  void refreshAll();
                }}
                className="rounded-lg bg-slate-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-600"
              >
                幂等重放上次调用
              </button>
            </div>

            <div className="space-y-2">
              {[...(approvalData?.pending ?? []), ...(approvalData?.recent ?? []).filter((x: any) => x.status !== 'pending_approval')].map((inv: any) => (
                <div key={inv.id} className="rounded-xl border border-slate-800 bg-slate-900 p-4 text-xs">
                  <div className="flex items-center justify-between">
                    <div>
                      <strong className="text-sm">{inv.tool_name}</strong>
                      <span className={`ml-2 rounded px-2 py-0.5 text-[10px] font-mono ${
                        inv.status === 'pending_approval'
                          ? 'bg-amber-500/20 text-amber-300'
                          : inv.status === 'completed'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-rose-500/20 text-rose-300'
                      }`}>
                        {inv.status}
                      </span>
                    </div>
                    {inv.status === 'pending_approval' && (
                      <div className="flex gap-2">
                        <button
                          onClick={async () => {
                            await fetch(`/api/approvals/${inv.id}/approve`, {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ expectedArgsHash: inv.args_hash }),
                            });
                            void refreshAll();
                          }}
                          className="flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-white"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> 批准
                        </button>
                        <button
                          onClick={async () => {
                            await fetch(`/api/approvals/${inv.id}/reject`, {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ note: '人工拒绝' }),
                            });
                            void refreshAll();
                          }}
                          className="flex items-center gap-1 rounded bg-rose-600 px-2.5 py-1 text-white"
                        >
                          <XCircle className="h-3.5 w-3.5" /> 拒绝
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="mt-1.5 font-mono text-[11px] text-slate-400 break-all">
                    args: {inv.args_json}
                  </div>
                  <div className="mt-1 font-mono text-[10px] text-sky-400">
                    args_hash: {inv.args_hash}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 6. 可观测与隔离评测 */}
        {tab === 'observability' && (
          <div className="flex-1 space-y-4 overflow-y-auto p-6">
            <div className="grid gap-3 md:grid-cols-4 text-xs">
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                <div className="text-slate-400">导出字节上限</div>
                <div className="mt-1 text-lg font-semibold text-sky-300">64 KiB</div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                <div className="text-slate-400">异步超时熔断</div>
                <div className="mt-1 text-lg font-semibold text-amber-300">3,000 ms</div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                <div className="text-slate-400">累计 Trace</div>
                <div className="mt-1 text-lg font-semibold">{telemetryData?.totalTraces ?? 0}</div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
                <div className="text-slate-400">反馈平均评分</div>
                <div className="mt-1 text-lg font-semibold text-emerald-300">
                  {telemetryData?.avgScore ?? '-'}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
              <div className="mb-3 text-sm font-semibold">隔离对照评测报告（无密钥环境实测）</div>
              {evalReport?.available ? (
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-800/70 text-slate-300">
                    <tr>
                      <th className="p-2.5">实验维度</th>
                      <th className="p-2.5">基线（Baseline）</th>
                      <th className="p-2.5">策略组（Treatment）</th>
                      <th className="p-2.5">结果</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {evalReport.results.map((r: any) => (
                      <tr key={r.experiment}>
                        <td className="p-2.5 font-medium">{r.experiment}</td>
                        <td className="p-2.5 text-slate-400">{r.baseline}</td>
                        <td className="p-2.5 text-sky-300">{r.treatment}</td>
                        <td className="p-2.5">{r.pass ? '✅ PASS' : '❌ FAIL'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="text-xs text-slate-400">请运行 npm run eval:isolated 生成评测报告</div>
              )}
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
              <div className="mb-2 text-sm font-semibold">最近 Trace（排队 vs 传输耗时拆分）</div>
              <div className="space-y-1.5 text-xs">
                {(telemetryData?.recentSpans ?? []).length === 0 ? (
                  <div className="text-slate-500">先在「对话工作台」发送一条消息生成 Trace</div>
                ) : (
                  telemetryData.recentSpans.map((s: any) => (
                    <div key={s.traceId} className="flex items-center justify-between rounded bg-slate-950 px-3 py-2">
                      <span className="font-mono text-sky-300">{s.traceId}</span>
                      <span className="text-slate-400">
                        queue={s.queueWaitMs}ms | stream={s.modelStreamMs}ms | saved={s.savedTokens} tok
                      </span>
                      <button
                        onClick={async () => {
                          await fetch(`/api/telemetry/${s.traceId}/feedback`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ score: 5, comment: '质量良好' }),
                          });
                          void refreshAll();
                        }}
                        className="rounded bg-emerald-700/80 px-2 py-0.5 text-[11px] text-white"
                      >
                        {s.feedback ? `已评 ${s.feedback.score}★` : '评分 5★'}
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
