import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  Brain,
  CheckCircle2,
  Clock,
  Layers,
  MessageSquare,
  Monitor,
  Moon,
  Send,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Sun,
  Users,
  XCircle,
} from 'lucide-react';
import {
  buildDemoReply,
  CAPABILITIES,
  GROUP_TRANSCRIPT,
  INITIAL_CHATS,
  MEMORIES,
  STEWARDS,
  TASKS,
  USAGE_BARS,
  type DemoMessage,
  type SectionKey,
} from './mockData';

const NAV_ITEMS: Array<{ key: SectionKey; label: string; icon: typeof MessageSquare }> = [
  { key: 'chat', label: '对话', icon: MessageSquare },
  { key: 'groups', label: '群聊', icon: Users },
  { key: 'memory', label: '记忆', icon: Brain },
  { key: 'capabilities', label: '能力', icon: Layers },
  { key: 'tasks', label: '任务', icon: Clock },
  { key: 'usage', label: '用量', icon: Activity },
];

function parseLocation() {
  const isMobileRoute = window.location.pathname.replace(/\/+$/, '').endsWith('/mobile');
  const hash = window.location.hash.replace(/^#\/?/, '');
  const [part, sub] = hash.split('/');
  let section: SectionKey = 'chat';
  let stewardId = 'xiaoguan';
  if (part === 'groups' || part === 'memory' || part === 'capabilities' || part === 'tasks' || part === 'usage') {
    section = part;
  } else if (part === 'chat' && sub && STEWARDS.some((s) => s.id === sub)) {
    stewardId = sub;
  }
  return { isMobileRoute, section, stewardId };
}

function WorkbenchInner({
  mobileMode,
  dark,
  onToggleDark,
  onToggleDevice,
  section,
  stewardId,
  onNavigate,
}: {
  mobileMode: boolean;
  dark: boolean;
  onToggleDark: () => void;
  onToggleDevice: () => void;
  section: SectionKey;
  stewardId: string;
  onNavigate: (sec: SectionKey, sid?: string) => void;
}) {
  const [chats, setChats] = useState<Record<string, DemoMessage[]>>(INITIAL_CHATS);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [memories, setMemories] = useState(MEMORIES);
  const endRef = useRef<HTMLDivElement>(null);

  const activeSteward = STEWARDS.find((s) => s.id === stewardId) ?? STEWARDS[0];
  const messages = chats[activeSteward.id] ?? [];

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streaming]);

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || streaming) return;
    setInput('');
    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const userMsg: DemoMessage = { id: `u_${Date.now()}`, role: 'user', content: text, time };
    const botId = `b_${Date.now()}`;
    const fullReply = buildDemoReply(activeSteward.name, text);

    setChats((prev) => ({
      ...prev,
      [activeSteward.id]: [
        ...(prev[activeSteward.id] ?? []),
        userMsg,
        { id: botId, role: 'assistant', content: '', time },
      ],
    }));

    setStreaming(true);
    let idx = 0;
    const timer = window.setInterval(() => {
      idx += 4;
      const slice = fullReply.slice(0, idx);
      setChats((prev) => ({
        ...prev,
        [activeSteward.id]: (prev[activeSteward.id] ?? []).map((m) =>
          m.id === botId ? { ...m, content: slice } : m,
        ),
      }));
      if (idx >= fullReply.length) {
        window.clearInterval(timer);
        setStreaming(false);
      }
    }, 18);
  };

  const updateApproval = (msgId: string, nextStatus: 'approved' | 'rejected') => {
    setChats((prev) => ({
      ...prev,
      [activeSteward.id]: (prev[activeSteward.id] ?? []).map((m) =>
        m.id === msgId && m.toolCall ? { ...m, toolCall: { ...m.toolCall, status: nextStatus } } : m,
      ),
    }));
    if (nextStatus === 'approved') {
      setMemories((prev) =>
        prev.map((mem) => (mem.id === 'mem-3' ? { ...mem, grant: 'active' } : mem)),
      );
    }
  };

  return (
    <div className="flex h-full w-full overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* 桌面端左侧栏 */}
      {!mobileMode && (
        <aside className="flex w-60 shrink-0 flex-col border-r border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-900/90">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow-sm">
                <Bot className="h-4.5 w-4.5" />
              </div>
              <div>
                <div className="text-sm font-semibold tracking-tight">OpenSteward</div>
                <div className="text-[10px] text-slate-400">静态演示工作台</div>
              </div>
            </div>
          </div>

          <nav className="grid grid-cols-3 gap-1 p-2.5 border-b border-slate-100 dark:border-slate-800">
            {NAV_ITEMS.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                onClick={() => onNavigate(key, activeSteward.id)}
                className={`flex flex-col items-center gap-1 rounded-lg py-2 text-[11px] font-medium transition ${
                  section === key
                    ? 'bg-sky-50 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300'
                    : 'text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </nav>

          <div className="flex-1 overflow-y-auto p-2.5">
            <div className="px-2 pb-1.5 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
              Stewards
            </div>
            <div className="space-y-1">
              {STEWARDS.map((s) => {
                const active = section === 'chat' && s.id === activeSteward.id;
                return (
                  <button
                    key={s.id}
                    onClick={() => onNavigate('chat', s.id)}
                    className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                      active
                        ? 'bg-slate-100 dark:bg-slate-800'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-xs font-semibold text-white ${s.color}`}
                    >
                      {s.badge}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between">
                        <span className="truncate text-xs font-semibold">{s.name}</span>
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            s.status === 'online' ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'
                          }`}
                        />
                      </div>
                      <div className="truncate text-[11px] text-slate-400">{s.role}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border-t border-slate-100 p-2.5 space-y-1.5 dark:border-slate-800">
            <button
              onClick={onToggleDevice}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 py-1.5 text-xs text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            >
              <Smartphone className="h-3.5 w-3.5" /> 切换移动端预览
            </button>
            <button
              onClick={onToggleDark}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
            >
              {dark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              {dark ? '切换浅色' : '切换深色'}
            </button>
          </div>
        </aside>
      )}

      {/* 主内容区 */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-13 shrink-0 items-center justify-between border-b border-slate-200/80 bg-white/90 px-4 backdrop-blur dark:border-slate-800 dark:bg-slate-900/80">
          <div className="flex items-center gap-2.5 min-w-0">
            {mobileMode && (
              <div
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br text-[11px] font-semibold text-white ${activeSteward.color}`}
              >
                {activeSteward.badge}
              </div>
            )}
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">
                {section === 'chat'
                  ? activeSteward.name
                  : NAV_ITEMS.find((n) => n.key === section)?.label}
              </div>
              {section === 'chat' && (
                <div className="truncate text-[11px] text-slate-400">
                  {activeSteward.role} · {activeSteward.model}
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-[10px] font-medium text-sky-600 dark:bg-sky-500/15 dark:text-sky-300">
              免登录 Demo
            </span>
            {mobileMode && (
              <button
                onClick={onToggleDark}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
                title="切换主题"
              >
                {dark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              </button>
            )}
          </div>
        </header>

        {/* 对话视图 */}
        {section === 'chat' && (
          <>
            {mobileMode && (
              <div className="flex gap-1.5 overflow-x-auto border-b border-slate-100 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
                {STEWARDS.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => onNavigate('chat', s.id)}
                    className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${
                      s.id === activeSteward.id
                        ? 'bg-sky-600 text-white'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {s.name}
                  </button>
                ))}
              </div>
            )}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
              {messages.map((m) => (
                <div key={m.id} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed shadow-sm ${
                      m.role === 'user'
                        ? 'bg-sky-600 text-white'
                        : 'border border-slate-200/80 bg-white text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200'
                    }`}
                  >
                    {m.thinking && (
                      <div className="mb-2 flex items-center gap-1.5 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-500 dark:bg-slate-800/80 dark:text-slate-400">
                        <Sparkles className="h-3 w-3 shrink-0 text-sky-500" />
                        <span>{m.thinking}</span>
                      </div>
                    )}
                    {m.toolCall && (
                      <div className="mb-2.5 rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs dark:border-slate-700 dark:bg-slate-950/60">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                            {m.toolCall.name}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              m.toolCall.status === 'pending_approval'
                                ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                                : m.toolCall.status === 'rejected'
                                ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                                : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                            }`}
                          >
                            {m.toolCall.status}
                          </span>
                        </div>
                        <div className="mt-1 break-all font-mono text-[10px] text-slate-500">
                          {m.toolCall.argsSummary}
                        </div>
                        {m.toolCall.hashPrefix && (
                          <div className="mt-0.5 font-mono text-[10px] text-sky-600 dark:text-sky-400">
                            精确内容审批校验：{m.toolCall.hashPrefix}…
                          </div>
                        )}
                        {m.toolCall.status === 'pending_approval' && (
                          <div className="mt-2 flex gap-2">
                            <button
                              onClick={() => updateApproval(m.id, 'approved')}
                              className="flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-500"
                            >
                              <CheckCircle2 className="h-3 w-3" /> 批准执行
                            </button>
                            <button
                              onClick={() => updateApproval(m.id, 'rejected')}
                              className="flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-500"
                            >
                              <XCircle className="h-3 w-3" /> 拒绝
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                    <div className="whitespace-pre-wrap">
                      {m.content || (streaming ? '思考中…' : '')}
                    </div>
                    <div
                      className={`mt-1.5 text-[10px] ${
                        m.role === 'user' ? 'text-sky-100/80' : 'text-slate-400'
                      }`}
                    >
                      {m.time}
                    </div>
                  </div>
                </div>
              ))}
              <div ref={endRef} />
            </div>

            <form
              onSubmit={handleSend}
              className="border-t border-slate-200/80 bg-white p-3 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="mx-auto flex max-w-3xl items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-1.5 dark:border-slate-700 dark:bg-slate-950">
                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={`告诉 ${activeSteward.name} 你的想法…`}
                  className="flex-1 bg-transparent py-1.5 text-sm outline-none placeholder:text-slate-400"
                />
                <button
                  type="submit"
                  disabled={streaming || !input.trim()}
                  className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-600 text-white transition hover:bg-sky-500 disabled:opacity-40"
                  aria-label="发送"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </div>
            </form>
          </>
        )}

        {/* 群聊编排 */}
        {section === 'groups' && (
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="text-sm font-semibold">发布前协同审查组（v1 结构化协议）</div>
              <p className="mt-1 text-xs text-slate-500">
                分离用户正文与调度动作，单成员等审批时自动让出发言槽，不阻塞其他成员推进。
              </p>
            </div>
            {GROUP_TRANSCRIPT.map((item) => (
              <div
                key={item.step}
                className="rounded-2xl border border-slate-200 bg-white p-4 text-xs shadow-sm dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-semibold">
                    <span className="flex h-6 w-6 items-center justify-center rounded-md bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300">
                      {item.badge}
                    </span>
                    Step #{item.step} · {item.sender}
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] ${
                      item.status === 'waiting_approval'
                        ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                        : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                    }`}
                  >
                    {item.status === 'waiting_approval' ? '挂起让槽' : '已完成'}
                  </span>
                </div>
                <p className="mt-2 text-sm text-slate-700 dark:text-slate-200">{item.body}</p>
                <div className="mt-2 font-mono text-[11px] text-sky-600 dark:text-sky-400">
                  dispatchAction: {item.action}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 记忆治理 */}
        {section === 'memory' && (
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {memories.map((m) => (
              <div
                key={m.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 text-xs shadow-sm dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-sky-50 px-2 py-0.5 font-mono text-sky-600 dark:bg-sky-500/15 dark:text-sky-300">
                      {m.category}
                    </span>
                    <span className="font-mono text-slate-400">v{m.version}</span>
                    <span className="text-slate-400">{m.source}</span>
                  </div>
                  <span
                    className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] ${
                      m.grant === 'stale'
                        ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                        : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                    }`}
                  >
                    {m.grant === 'stale' && <ShieldAlert className="h-3 w-3" />}
                    {m.grant === 'stale' ? 'stale 需重确认' : 'active'}
                  </span>
                </div>
                <p className="mt-2 text-sm text-slate-700 dark:text-slate-200">{m.content}</p>
              </div>
            ))}
          </div>
        )}

        {/* 能力装配 */}
        {section === 'capabilities' && (
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs dark:border-slate-800 dark:bg-slate-900">
              <div className="font-semibold">6 层优先级合并（只读挂载）</div>
              <div className="mt-1 font-mono text-[11px] text-slate-500">
                builtin → host → project → managed → workspace → plugin
              </div>
            </div>
            {CAPABILITIES.map((c) => (
              <div
                key={c.name}
                className="rounded-2xl border border-slate-200 bg-white p-4 text-xs shadow-sm dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sky-600 dark:text-sky-400">{c.kind}</span>
                    <span className="text-sm font-semibold">{c.name}</span>
                  </div>
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                    {c.layer}
                  </span>
                </div>
                <div className="mt-2 font-mono text-[11px] text-slate-500">
                  mount: {c.mount} · hash: {c.hash}
                  {c.overrides !== '-' ? ` · 覆盖 ${c.overrides}` : ''}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 定时任务 */}
        {section === 'tasks' && (
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {TASKS.map((t) => (
              <div
                key={t.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 text-xs shadow-sm dark:border-slate-800 dark:bg-slate-900"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold">{t.name}</span>
                  <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300">
                    {t.status}
                  </span>
                </div>
                <div className="mt-1.5 font-mono text-[11px] text-slate-500">
                  cron: {t.cron} · 上次运行: {t.lastRun} · 耗时: {t.duration}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 用量统计 */}
        {section === 'usage' && (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-xs text-slate-500">本周预算裁剪节省</div>
                <div className="mt-1 text-2xl font-bold text-emerald-600 dark:text-emerald-400">62.9%</div>
              </div>
              <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                <div className="text-xs text-slate-500">图片归档节省</div>
                <div className="mt-1 text-2xl font-bold text-sky-600 dark:text-sky-400">3,400 tok</div>
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="mb-3 text-xs font-semibold">近 7 日 Token 消耗与节省（千 Tokens）</div>
              <div className="flex h-40 items-end justify-between gap-2">
                {USAGE_BARS.map((b) => (
                  <div key={b.label} className="flex flex-1 flex-col items-center gap-1">
                    <div className="flex w-full items-end justify-center gap-0.5 h-32">
                      <div
                        className="w-2.5 rounded-t bg-sky-500"
                        style={{ height: `${(b.tokens / 70) * 100}%` }}
                        title={`实际 ${b.tokens}k`}
                      />
                      <div
                        className="w-2.5 rounded-t bg-emerald-400"
                        style={{ height: `${(b.saved / 70) * 100}%` }}
                        title={`节省 ${b.saved}k`}
                      />
                    </div>
                    <span className="text-[10px] text-slate-400">{b.label}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 移动端底部导航栏 */}
        {mobileMode && (
          <nav className="grid shrink-0 grid-cols-6 border-t border-slate-200/80 bg-white/95 py-1.5 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
            {NAV_ITEMS.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                onClick={() => onNavigate(key, activeSteward.id)}
                className={`flex flex-col items-center gap-0.5 py-1 text-[10px] font-medium ${
                  section === key
                    ? 'text-sky-600 dark:text-sky-400'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                <Icon className="h-4 w-4" />
                {label}
              </button>
            ))}
          </nav>
        )}
      </div>
    </div>
  );
}

export default function App() {
  const initial = parseLocation();
  const [isMobileRoute, setIsMobileRoute] = useState(initial.isMobileRoute);
  const [section, setSection] = useState<SectionKey>(initial.section);
  const [stewardId, setStewardId] = useState(initial.stewardId);
  const [dark, setDark] = useState(false);
  const [isRealMobileViewport, setIsRealMobileViewport] = useState(() => window.innerWidth < 768);

  useEffect(() => {
    const onResize = () => setIsRealMobileViewport(window.innerWidth < 768);
    const onHash = () => {
      const p = parseLocation();
      setSection(p.section);
      setStewardId(p.stewardId);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('hashchange', onHash);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('hashchange', onHash);
    };
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  const navigate = (sec: SectionKey, sid?: string) => {
    const nextSid = sid ?? stewardId;
    setSection(sec);
    setStewardId(nextSid);
    window.location.hash = sec === 'chat' ? `#/chat/${nextSid}` : `#/${sec}`;
  };

  const toggleDevice = () => {
    const nextMobile = !isMobileRoute;
    setIsMobileRoute(nextMobile);
    const targetPath = nextMobile ? '/mobile' : '/';
    window.history.replaceState(null, '', `${targetPath}${window.location.hash || `#/chat/${stewardId}`}`);
  };

  // 真机手机视口或直接访问 /mobile：
  // - 手机真机：全屏自适应展示移动端布局
  // - 电脑打开 /mobile：居中精致 iPhone 边框预览壳 + 右上角切回桌面端
  if (isMobileRoute || isRealMobileViewport) {
    if (isRealMobileViewport) {
      return (
        <WorkbenchInner
          mobileMode
          dark={dark}
          onToggleDark={() => setDark((d) => !d)}
          onToggleDevice={toggleDevice}
          section={section}
          stewardId={stewardId}
          onNavigate={navigate}
        />
      );
    }
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-200/80 p-6 dark:bg-slate-950">
        <div className="mb-4 flex items-center gap-3">
          <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            OpenSteward · 移动端体验预览
          </span>
          <button
            onClick={toggleDevice}
            className="flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 shadow-sm hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <Monitor className="h-3.5 w-3.5" /> 返回桌面工作台
          </button>
        </div>
        <div className="h-[780px] w-[390px] overflow-hidden rounded-[44px] border-[10px] border-slate-900 bg-white shadow-2xl dark:border-slate-700">
          <WorkbenchInner
            mobileMode
            dark={dark}
            onToggleDark={() => setDark((d) => !d)}
            onToggleDevice={toggleDevice}
            section={section}
            stewardId={stewardId}
            onNavigate={navigate}
          />
        </div>
      </div>
    );
  }

  return (
    <WorkbenchInner
      mobileMode={false}
      dark={dark}
      onToggleDark={() => setDark((d) => !d)}
      onToggleDevice={toggleDevice}
      section={section}
      stewardId={stewardId}
      onNavigate={navigate}
    />
  );
}
