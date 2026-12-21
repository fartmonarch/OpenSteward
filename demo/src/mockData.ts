export type SectionKey = 'chat' | 'groups' | 'memory' | 'capabilities' | 'tasks' | 'usage';

export interface StewardProfile {
  id: string;
  name: string;
  role: string;
  badge: string;
  color: string;
  model: string;
  status: 'online' | 'busy' | 'idle';
  summary: string;
}

export interface DemoMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  time: string;
  thinking?: string;
  toolCall?: {
    name: string;
    risk: 'read_only' | 'approval_required';
    status: 'completed' | 'pending_approval' | 'approved' | 'rejected';
    argsSummary: string;
    hashPrefix?: string;
  };
}

export const STEWARDS: StewardProfile[] = [
  {
    id: 'xiaoguan',
    name: '小管',
    role: '主控 Steward',
    badge: '主',
    color: 'from-sky-500 to-indigo-500',
    model: 'deepseek-chat',
    status: 'online',
    summary: '负责日常协作、目标拆解、高危审批协调与跨工作区记忆调度。',
  },
  {
    id: 'architect',
    name: '架构师',
    role: '系统设计',
    badge: '架',
    color: 'from-emerald-500 to-teal-500',
    model: 'claude-3-7-sonnet',
    status: 'online',
    summary: '聚焦运行时解耦、并发队列控制、SQLite 迁移与安全边界审查。',
  },
  {
    id: 'reviewer',
    name: '审校官',
    role: 'Code Review',
    badge: '审',
    color: 'from-amber-500 to-orange-500',
    model: 'deepseek-reasoner',
    status: 'idle',
    summary: '检查 PR 差异、故障恢复策略与边界条件回归测试覆盖率。',
  },
  {
    id: 'researcher',
    name: '调研员',
    role: '技术情报',
    badge: '研',
    color: 'from-violet-500 to-purple-500',
    model: 'deepseek-chat',
    status: 'idle',
    summary: '整理文档摘要、对比开源方案并沉淀结构化决策记忆。',
  },
];

export const INITIAL_CHATS: Record<string, DemoMessage[]> = {
  xiaoguan: [
    {
      id: 'm1',
      role: 'user',
      content: '帮我梳理一下昨晚发布到腾讯云后的健康状态，并把需要注意的风险项记到决策记忆里。',
      time: '09:42',
    },
    {
      id: 'm2',
      role: 'assistant',
      thinking: '先调用只读健康检查工具确认服务与 SQLite 队列态，再发起一条需人工确认的高危写入请求。',
      toolCall: {
        name: 'system_health_check',
        risk: 'read_only',
        status: 'completed',
        argsSummary: '{ target: "steward.fartmonarch.xyz/api/health" }',
      },
      content:
        '已完成线上巡检，当前 `steward.fartmonarch.xyz` 运行健康：\n\n• **服务状态**：`healthy`（PM2 在线，Caddy HTTPS/WSS 转发正常）\n• **CI/CD 链路**：GitHub Actions `rsync -azc` 增量同步已全绿，耗时约 4m18s\n• **建议关注**：若后续新增或升级 npm 依赖，记得在服务器对应目录补跑一次 `npm install` 后重启。',
      time: '09:42',
    },
    {
      id: 'm3',
      role: 'assistant',
      toolCall: {
        name: 'workspace_memory_write',
        risk: 'approval_required',
        status: 'pending_approval',
        argsSummary: '{ category: "decision", version: 2, note: "公网部署禁止开启 MINICLAW_DEMO_OPEN" }',
        hashPrefix: 'sha256:9f3a81e2c4b0',
      },
      content: '以下写入将修订工作区核心决策记忆（v1 → v2），并自动使旧版本跨工作区授权失效。请确认精确内容后批准：',
      time: '09:43',
    },
  ],
  architect: [
    {
      id: 'a1',
      role: 'user',
      content: '为什么 GroupQueue 同会话必须严格串行，而不是全并发？',
      time: '昨天 21:15',
    },
    {
      id: 'a2',
      role: 'assistant',
      content:
        '核心原因是避免**上下文竞态乱序**：\n1. 若用户连续发送两条消息并发执行，后一条可能先读到旧历史并先写回数据库，导致多轮对话因果错位。\n2. OpenSteward 采用 **同 Session FIFO 串行 + 跨 Session 全局并发上限 + 指数退避重试**，既守住单会话有序性，又防止突发请求打爆上游 API 限流。',
      time: '昨天 21:15',
    },
  ],
  reviewer: [
    {
      id: 'r1',
      role: 'user',
      content: '帮我确认一下流式输出取消后，零输出轮次是否会污染会话历史？',
      time: '昨天 18:04',
    },
    {
      id: 'r2',
      role: 'assistant',
      content:
        '已核对 PR #17 的修复逻辑：当用户在模型首字输出前点击取消（zero-output cancelled turn）时，Pi Runner 会回滚本次会话历史记录，避免留下悬空的半截 user 消息影响下一轮推理。',
      time: '昨天 18:04',
    },
  ],
  researcher: [
    {
      id: 's1',
      role: 'user',
      content: '对比一下静态演示站部署在 Cloudflare Pages 和腾讯云服务器的差异。',
      time: '12-20',
    },
    {
      id: 's2',
      role: 'assistant',
      content:
        '建议采用**双轨物理隔离**：\n• **私人真实版**放腾讯云 2H4G：保留 `node:sqlite`、原生 WebSocket 长连接、真实 API Key 与完整登录鉴权。\n• **HR 静态演示版**放 Cloudflare Pages / Vercel：免费、全球 CDN 秒开、零 API 费用、免登录直达满数据工作台，彻底避免误删或刷爆额度。',
      time: '12-20',
    },
  ],
};

export const GROUP_TRANSCRIPT = [
  {
    step: 1,
    sender: '小管',
    badge: '主',
    status: 'completed',
    body: '收到发布前巡检任务：请架构师核对能力清单哈希，审校官检查回滚策略。',
    action: 'handoff → architect',
  },
  {
    step: 2,
    sender: '架构师',
    badge: '架',
    status: 'completed',
    body: '已完成 6 层优先级合并（builtin → host → project → managed → workspace → plugin），所有挂载均锁定为只读 `ro`，manifestHash 一致。',
    action: 'delegate_tool → system_health_check',
  },
  {
    step: 3,
    sender: '审校官',
    badge: '审',
    status: 'waiting_approval',
    body: '写变更日志前触发高危写操作审批，当前已自动挂起并让出发言槽，不阻塞其他成员继续总结。',
    action: 'request_approval → write_changelog',
  },
];

export const MEMORIES = [
  { id: 'mem-1', category: 'decision', version: 2, source: 'session:xiaoguan', scope: 'global', grant: 'active', content: '公网生产环境严禁开启 MINICLAW_DEMO_OPEN，演示站点必须与真实版物理隔离。' },
  { id: 'mem-2', category: 'lesson', version: 1, source: 'session:architect', scope: 'workspace', grant: 'active', content: 'Windows NTFS 上新建快照目录立即 renameSync 易触发 EPERM，需带退避重试与拷贝兜底。' },
  { id: 'mem-3', category: 'fact', version: 3, source: 'session:researcher', scope: 'cross-ws', grant: 'stale', content: '部署链路已切换至 rsync -azc 增量同步，原 v2 跨工作区授权待重新确认。' },
  { id: 'mem-4', category: 'todo', version: 1, source: 'session:reviewer', scope: 'workspace', grant: 'active', content: '上线前完成移动端真机输入框软键盘与抽屉开合验收。' },
];

export const CAPABILITIES = [
  { kind: 'skill', name: 'code-review', layer: 'workspace', overrides: 'builtin', hash: '8a31f4c920d1', mount: '/workspace/.skills/code-review (ro)' },
  { kind: 'skill', name: 'incident-triage', layer: 'managed', overrides: '-', hash: '5c19e08bb2a4', mount: '/workspace/.skills/incident-triage (ro)' },
  { kind: 'mcp', name: 'filesystem-ro', layer: 'project', overrides: '-', hash: '3f7d90e1c6b8', mount: '/workspace/.mcp/filesystem-ro (ro)' },
  { kind: 'mcp', name: 'browser-use', layer: 'plugin', overrides: 'host', hash: 'c4e02a719d55', mount: '/workspace/.mcp/browser-use (ro)' },
];

export const TASKS = [
  { id: 't1', name: '每日线上健康与队列巡检', cron: '0 9 * * *', lastRun: '今天 09:00', status: 'succeeded', duration: '1.2s' },
  { id: 't2', name: 'SQLite WAL 快照备份', cron: '0 3 * * *', lastRun: '今天 03:00', status: 'succeeded', duration: '2.8s' },
  { id: 't3', name: '周度 Token 预算汇总', cron: '0 10 * * 1', lastRun: '周一 10:00', status: 'succeeded', duration: '0.9s' },
];

export const USAGE_BARS = [
  { label: 'Mon', tokens: 38, saved: 22 },
  { label: 'Tue', tokens: 52, saved: 34 },
  { label: 'Wed', tokens: 46, saved: 28 },
  { label: 'Thu', tokens: 68, saved: 44 },
  { label: 'Fri', tokens: 41, saved: 30 },
  { label: 'Sat', tokens: 29, saved: 19 },
  { label: 'Sun', tokens: 35, saved: 25 },
];

export function buildDemoReply(stewardName: string, prompt: string): string {
  const short = prompt.slice(0, 36);
  return `（静态演示模式 · ${stewardName}）\n\n已收到你的消息：「${short}」。\n• 在真实部署版中，该请求会经过 **GroupQueue 同会话串行队列** → **声明式 Prompt 预算裁剪** → **Durable 幂等执行账本** → **WebSocket 实时流式推送**。\n• 当前站点为免登录静态演示版，零 API 消耗，你可以继续切换 **群聊 / 记忆 / 能力 / 任务 / 用量** 体验完整界面，或切换至 \`/mobile\` 体验移动端！`;
}
