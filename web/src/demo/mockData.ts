import type {
  AgentProfile,
  GroupInfo,
  ModelConfigOption,
} from '../types';
import type { AppearanceConfig, SetupStatus, UserPublic } from '../stores/auth';
import type { Message } from '../stores/chat';
import type { ScheduledTask } from '../stores/tasks';
import type { Skill } from '../stores/skills';
import type { McpServer } from '../stores/mcp-servers';

const now = new Date();
const iso = (minutesAgo: number) =>
  new Date(now.getTime() - minutesAgo * 60_000).toISOString();

export const DEMO_USER: UserPublic = {
  id: 'user-demo-owner',
  username: 'demo',
  display_name: '访客体验官',
  role: 'admin',
  status: 'active',
  permissions: [
    'manage_system_config',
    'manage_group_env',
    'manage_users',
    'manage_invites',
    'view_audit_log',
    'manage_billing',
  ],
  must_change_password: false,
  disable_reason: null,
  notes: '静态演示账号（数据仅保存在浏览器内存，无后端 API 消耗）',
  created_at: iso(60 * 24 * 30),
  last_login_at: iso(2),
  last_active_at: iso(0),
  deleted_at: null,
  avatar_emoji: '🧑‍💻',
  avatar_color: '#1456f0',
  avatar_url: null,
  ai_name: '小管家',
  ai_avatar_emoji: '✨',
  ai_avatar_color: '#1456f0',
  ai_avatar_url: null,
  default_require_mention: false,
};

export const DEMO_APPEARANCE: AppearanceConfig = {
  appName: 'OpenSteward',
  aiName: '小管家',
  aiAvatarEmoji: '✨',
  aiAvatarColor: '#1456f0',
  aiAvatarUrl: null,
  aiAvatarMode: 'brand',
};

export const DEMO_SETUP_STATUS: SetupStatus = {
  needsSetup: false,
  claudeConfigured: true,
  feishuConfigured: false,
  providerSetupSkipped: false,
};

export const DEMO_MODEL_CONFIGS: ModelConfigOption[] = [
  {
    id: 'model-deepseek-chat',
    name: 'DeepSeek V3.2（演示模拟）',
    type: 'third_party',
    enabled: true,
    anthropic_model: 'deepseek-chat',
    is_default: true,
  },
  {
    id: 'model-claude-sonnet',
    name: 'Claude Sonnet 4.5（演示模拟）',
    type: 'official',
    enabled: true,
    anthropic_model: 'claude-sonnet-4-5',
    is_default: false,
  },
];

const defaultRuntimePolicy: AgentProfile['runtime_policy'] = {
  reasoning: { effort: 'inherit' },
  context: { source: 'managed' },
  skills: { mode: 'inherit', ids: [] },
  mcp: { mode: 'inherit', ids: [] },
};

export const DEMO_AGENT_PROFILES: AgentProfile[] = [
  {
    id: 'steward-main',
    owner_user_id: DEMO_USER.id,
    name: '小管家',
    identity_prompt:
      '你是 OpenSteward 的主控个人智能体「小管家」，负责理解用户意图、拆解长周期任务并协调专业 Steward 完成执行。',
    soul_prompt: '简洁务实、先给结论再给依据；遇到不可逆写入或外部发信主动请求人工确认。',
    agents_prompt: '遇到代码评审委派给「代码审查官」，调研任务委派给「产品研究员」。',
    tools_prompt: '优先使用只读工具核实事实，必要时调用工作区记忆检索。',
    prompt_mode: 'append',
    include_claude_preset: true,
    avatar_emoji: '🤖',
    avatar_color: '#1456f0',
    avatar_shape: 'rounded',
    avatar_url: null,
    model_config_id: 'model-deepseek-chat',
    runtime_policy: defaultRuntimePolicy,
    effective_runtime_policy: defaultRuntimePolicy,
    identity_hash: 'sha256-demo-main-01',
    version: 3,
    is_default: true,
    status: 'active',
    created_at: iso(60 * 24 * 28),
    updated_at: iso(180),
  },
  {
    id: 'steward-code',
    owner_user_id: DEMO_USER.id,
    name: '代码审查官',
    identity_prompt:
      '你是专注架构设计与代码质量的 Steward，擅长 TypeScript、Node.js、SQLite 与分布式状态机审查。',
    soul_prompt: '只报真实缺陷与边界条件，不吹毛求疵，不编造不存在的风险。',
    agents_prompt: '在多 Steward 群聊中负责审查变更影响面与回归用例完整性。',
    tools_prompt: '结合 git diff、类型检查与最小复现用例给出可执行建议。',
    prompt_mode: 'append',
    include_claude_preset: true,
    avatar_emoji: '🛡️',
    avatar_color: '#0f766e',
    avatar_shape: 'rounded',
    avatar_url: null,
    model_config_id: 'model-claude-sonnet',
    runtime_policy: defaultRuntimePolicy,
    effective_runtime_policy: defaultRuntimePolicy,
    identity_hash: 'sha256-demo-code-02',
    version: 2,
    is_default: false,
    status: 'active',
    created_at: iso(60 * 24 * 20),
    updated_at: iso(360),
  },
  {
    id: 'steward-research',
    owner_user_id: DEMO_USER.id,
    name: '产品研究员',
    identity_prompt:
      '你是负责竞品调研、方案对比与周报整理的研究型 Steward，擅长结构化提炼关键指标。',
    soul_prompt: '所有数据与结论必须标注来源或明确区分假设与实测。',
    agents_prompt: '输出 Markdown 表格与可执行行动清单，供小管家调度后续任务。',
    tools_prompt: '善用检索与文档摘要工具，控制上下文预算避免冗余引用。',
    prompt_mode: 'append',
    include_claude_preset: true,
    avatar_emoji: '🧭',
    avatar_color: '#7c3aed',
    avatar_shape: 'rounded',
    avatar_url: null,
    model_config_id: 'model-deepseek-chat',
    runtime_policy: defaultRuntimePolicy,
    effective_runtime_policy: defaultRuntimePolicy,
    identity_hash: 'sha256-demo-research-03',
    version: 2,
    is_default: false,
    status: 'active',
    created_at: iso(60 * 24 * 14),
    updated_at: iso(60 * 12),
  },
  {
    id: 'steward-ops',
    owner_user_id: DEMO_USER.id,
    name: '运维守卫者',
    identity_prompt:
      '你是负责 CI/CD 流水线、PM2/Caddy 运行时健康检查与告警排障的运维 Steward。',
    soul_prompt: '高风险操作（删库、覆写环境变量、重启生产）必须走人工审批。',
    agents_prompt: '异常时优先收集日志、区分瞬时抖动与真实故障，给出回滚方案。',
    tools_prompt: '读取 health endpoint、部署日志与资源监控快照。',
    prompt_mode: 'append',
    include_claude_preset: true,
    avatar_emoji: '⚙️',
    avatar_color: '#d97706',
    avatar_shape: 'rounded',
    avatar_url: null,
    model_config_id: 'model-deepseek-chat',
    runtime_policy: defaultRuntimePolicy,
    effective_runtime_policy: defaultRuntimePolicy,
    identity_hash: 'sha256-demo-ops-04',
    version: 1,
    is_default: false,
    status: 'active',
    created_at: iso(60 * 24 * 10),
    updated_at: iso(60 * 24 * 2),
  },
];

export const DEMO_GROUPS: Record<string, GroupInfo> = {
  'web:home': {
    name: '小管家（主工作台）',
    folder: 'home',
    added_at: iso(60 * 24 * 28),
    interaction_mode: 'assistant',
    kind: 'home',
    is_home: true,
    is_my_home: true,
    can_modify: true,
    editable: true,
    deletable: false,
    lastMessage: '已为你整理好 OpenSteward 三层架构总览与本次上线检查清单。',
    lastMessageTime: iso(6),
    execution_mode: 'host',
    pinned_at: iso(60 * 24 * 2),
    activation_mode: 'always',
    require_mention: false,
    agent_profile_id: 'steward-main',
    agent_profile_name: '小管家',
    agent_profile_version: 3,
    agent_profile_avatar_emoji: '🤖',
    agent_profile_avatar_color: '#1456f0',
    agent_profile_avatar_shape: 'rounded',
  },
  'web:code-review': {
    name: '代码审查官 · 核心运行时',
    folder: 'code-review',
    added_at: iso(60 * 24 * 20),
    interaction_mode: 'assistant',
    kind: 'web',
    can_modify: true,
    editable: true,
    deletable: true,
    lastMessage: '已完成 plugin-importer Windows EPERM 重试补丁的回归核查。',
    lastMessageTime: iso(42),
    execution_mode: 'host',
    activation_mode: 'always',
    require_mention: false,
    agent_profile_id: 'steward-code',
    agent_profile_name: '代码审查官',
    agent_profile_version: 2,
    agent_profile_avatar_emoji: '🛡️',
    agent_profile_avatar_color: '#0f766e',
    agent_profile_avatar_shape: 'rounded',
  },
  'web:research': {
    name: '产品研究员 · 竞品与方案',
    folder: 'research',
    added_at: iso(60 * 24 * 14),
    interaction_mode: 'proactive',
    kind: 'web',
    can_modify: true,
    editable: true,
    deletable: true,
    lastMessage: '对比表已更新：Pi Durable 与传统无状态循环在断连恢复上的差异。',
    lastMessageTime: iso(130),
    execution_mode: 'host',
    activation_mode: 'always',
    require_mention: false,
    agent_profile_id: 'steward-research',
    agent_profile_name: '产品研究员',
    agent_profile_version: 2,
    agent_profile_avatar_emoji: '🧭',
    agent_profile_avatar_color: '#7c3aed',
    agent_profile_avatar_shape: 'rounded',
  },
  'web:ops': {
    name: '运维守卫者 · 腾讯云 CI/CD',
    folder: 'ops',
    added_at: iso(60 * 24 * 10),
    interaction_mode: 'assistant',
    kind: 'web',
    can_modify: true,
    editable: true,
    deletable: true,
    lastMessage: '最近一次增量 rsync 部署耗时 4m18s，健康检查连续通过。',
    lastMessageTime: iso(290),
    execution_mode: 'host',
    activation_mode: 'always',
    require_mention: false,
    agent_profile_id: 'steward-ops',
    agent_profile_name: '运维守卫者',
    agent_profile_version: 1,
    agent_profile_avatar_emoji: '⚙️',
    agent_profile_avatar_color: '#d97706',
    agent_profile_avatar_shape: 'rounded',
  },
};

export const DEMO_MESSAGES: Record<string, Message[]> = {
  'web:home': [
    {
      id: 'msg-home-1',
      chat_jid: 'web:home',
      sender: DEMO_USER.id,
      sender_name: DEMO_USER.display_name,
      content: '帮我梳理一下 OpenSteward 目前的核心架构和已经落地的工程亮点，准备给面试官展示。',
      timestamp: iso(12),
      is_from_me: false,
    },
    {
      id: 'msg-home-2',
      chat_jid: 'web:home',
      sender: 'steward-main',
      sender_name: '小管家',
      content: `好的，这里是 **OpenSteward** 当前完整的三层运行时架构与核心工程亮点：

### 1. 整体分层
- **客户端层（\`web/\` + \`electron/\`）**：React 19 + Tailwind CSS v4 + shadcn/ui，同时适配桌面三栏工作台与移动端 PWA，经 WebSocket 接收流式事件。
- **控制面层（\`src/\`）**：Node.js 24 + Hono + \`node:sqlite\`，统一承担鉴权、多 Steward 调度、Workspace Memory v2、任务调度器 V2 与渠道可靠性对账。
- **执行面层（\`container/agent-runner/\`）**：独立进程运行 Pi / Claude Agent Runtime，按六层固定优先级装配 Skill 与 MCP。

### 2. 核心设计取舍
| 模块 | 关键机制 | 解决什么问题 |
| --- | --- | --- |
| 长任务恢复 | Durable Session + 工具副作用分级 | 断连/重启后避免盲目重放造成重复写入 |
| 多角色群聊 | 结构化调度协议 + 审批挂起让槽 | 防止自由发言死循环或单人审批阻塞全群 |
| 记忆治理 | 四类结构化记忆 + 版本绑定授权 | 防止原记忆修订后静默污染其他工作区 |
| 部署流水线 | GitHub Actions 增量 \`rsync -azc\` | 跨境传输从 22m35s 降至 4m18s |

> 当前你访问的是 **静态演示版**，可以直接在下方输入框发消息体验实时流式回复，也可以切换左侧菜单浏览团队、群聊、记忆、目标、任务、能力库与用量分析。`,
      timestamp: iso(6),
      is_from_me: true,
      source_kind: 'sdk_final',
      finalization_reason: 'completed',
    },
  ],
  'web:code-review': [
    {
      id: 'msg-code-1',
      chat_jid: 'web:code-review',
      sender: DEMO_USER.id,
      sender_name: DEMO_USER.display_name,
      content: 'Windows 下 plugin-importer 的 renameSync 偶尔报 EPERM，怎么修最稳？',
      timestamp: iso(48),
      is_from_me: false,
    },
    {
      id: 'msg-code-2',
      chat_jid: 'web:code-review',
      sender: 'steward-code',
      sender_name: '代码审查官',
      content: `这是 Windows NTFS 上杀毒软件 / 索引服务短暂持有新目录句柄的典型现象。推荐在 \`src/plugin-importer.ts\` 封装 \`renameDirectoryWithRetry()\`：

\`\`\`ts
// 指数退避重试 EPERM / EBUSY / EACCES，最终用 cpSync + rmSync 兜底
for (let attempt = 0; attempt < 5; attempt++) {
  try {
    fs.renameSync(src, dest);
    return;
  } catch (err: any) {
    if (!['EPERM', 'EBUSY', 'EACCES'].includes(err?.code)) throw err;
    sleepSync(80 * 2 ** attempt);
  }
}
\`\`\`

已配合 3 条单元测试覆盖：瞬时失败后成功、重试耗尽走拷贝兜底、非权限类错误直接抛出。`,
      timestamp: iso(42),
      is_from_me: true,
      source_kind: 'sdk_final',
      finalization_reason: 'completed',
    },
  ],
  'web:research': [
    {
      id: 'msg-res-1',
      chat_jid: 'web:research',
      sender: DEMO_USER.id,
      sender_name: DEMO_USER.display_name,
      content: '整理一下双轨部署（私人真实版 + HR 静态演示版）的利弊。',
      timestamp: iso(136),
      is_from_me: false,
    },
    {
      id: 'msg-res-2',
      chat_jid: 'web:research',
      sender: 'steward-research',
      sender_name: '产品研究员',
      content: `已整理完成：

| 对比项 | 私人真实版（腾讯云） | 静态演示版（Vercel） |
| --- | --- | --- |
| 运行架构 | Node.js 24 + SQLite + PM2 + Caddy | 纯静态 ` + "`web/`" + ` + 浏览器 Mock 拦截 |
| 登录安全 | 完整账号鉴权，关闭免登录 | 免登录秒开，无任何真实密钥 |
| API 成本 | 真实调用大模型 | 零 API 消耗，支持无限并发 |
| 适用场景 | 个人日常真实使用 | 简历展示 / HR 体验 |

- **结论**：两条轨道完全隔离，既能保证个人数据与密钥安全，又能让面试官零门槛体验完整原版前端交互。`,
      timestamp: iso(130),
      is_from_me: true,
      source_kind: 'sdk_final',
      finalization_reason: 'completed',
    },
  ],
  'web:ops': [
    {
      id: 'msg-ops-1',
      chat_jid: 'web:ops',
      sender: DEMO_USER.id,
      sender_name: DEMO_USER.display_name,
      content: '帮我看一下最近一次部署流水线耗时和健康检查状态。',
      timestamp: iso(295),
      is_from_me: false,
    },
    {
      id: 'msg-ops-2',
      chat_jid: 'web:ops',
      sender: 'steward-ops',
      sender_name: '运维守卫者',
      content: `最近一次 GitHub Actions 流水线状态：**Success** ✅

- **构建阶段**（\`tsc\` + \`web\` + \`agent-runner\`）：约 \`1m40s\`
- **增量传输**（\`rsync -azc --delete\`）：仅同步变化字节，排除 \`*.map\`
- **健康检查重试**（15 × 2s）：\`http://127.0.0.1:3000/api/status\` 返回 \`200 OK\`
- **并发保护**：启用 \`concurrency.cancel-in-progress: true\` 避免旧 Run 抢占覆盖`,
      timestamp: iso(290),
      is_from_me: true,
      source_kind: 'sdk_final',
      finalization_reason: 'completed',
    },
  ],
};

export const DEMO_TASKS: ScheduledTask[] = [
  {
    id: 'task-daily-digest',
    group_folder: 'home',
    chat_jid: 'web:home',
    prompt: '每日 09:00 汇总昨日工作区对话、待确认审批与未完成目标',
    schedule_type: 'cron',
    schedule_value: '0 9 * * *',
    context_mode: 'group',
    execution_type: 'agent',
    next_run: new Date(now.getTime() + 8 * 3600_000).toISOString(),
    last_run: iso(60 * 16),
    last_result: '已生成 3 条昨日摘要与 1 条待办提醒',
    status: 'active',
    created_at: iso(60 * 24 * 12),
    execution_mode: 'host',
    workspace_jid: 'web:home',
    workspace_folder: 'home',
    revision: 2,
    updated_at: iso(60 * 16),
  },
  {
    id: 'task-health-check',
    group_folder: 'ops',
    chat_jid: 'web:ops',
    prompt: '每 30 分钟探测生产健康检查与内存水位，异常时记录告警',
    schedule_type: 'interval',
    schedule_value: '1800000',
    context_mode: 'isolated',
    execution_type: 'script',
    script_command: 'curl -sf http://127.0.0.1:3000/api/status',
    next_run: new Date(now.getTime() + 18 * 60_000).toISOString(),
    last_run: iso(12),
    last_result: 'status=ok, rss=284MB',
    status: 'active',
    created_at: iso(60 * 24 * 7),
    execution_mode: 'host',
    workspace_jid: 'web:ops',
    workspace_folder: 'ops',
    revision: 1,
    updated_at: iso(12),
  },
];

export const DEMO_SKILLS: Skill[] = [
  {
    id: 'skill-code-review',
    name: 'code-review',
    description: '围绕边界条件、并发状态机与回归测试审查改动 Diff。',
    source: 'project',
    sourceKey: 'project:code-review',
    effective: true,
    enabled: true,
    userInvocable: true,
    allowedTools: ['read_file', 'git_diff'],
    argumentHint: '[pr-or-path]',
    updatedAt: iso(60 * 24),
    files: [{ name: 'SKILL.md', type: 'file', size: 2840 }],
  },
  {
    id: 'skill-architecture-brief',
    name: 'architecture-brief',
    description: '把指定模块整理成架构图、端到端调用链与失败恢复说明。',
    source: 'user',
    sourceKey: 'user:architecture-brief',
    effective: true,
    enabled: true,
    userInvocable: true,
    allowedTools: ['read_file', 'search'],
    argumentHint: '<module>',
    updatedAt: iso(60 * 36),
    files: [{ name: 'SKILL.md', type: 'file', size: 1920 }],
  },
];

export const DEMO_MCP_SERVERS: McpServer[] = [
  {
    id: 'github-mcp',
    source: 'system',
    sourceKey: 'system:github-mcp',
    readonly: true,
    conflictSources: [],
    effective: true,
    type: 'http',
    url: 'https://api.githubcopilot.com/mcp/',
    enabled: true,
    description: '用于查询 Issue、PR、Commit 与 Actions 状态。',
    addedAt: iso(60 * 24 * 15),
  },
  {
    id: 'context7',
    source: 'user',
    sourceKey: 'user:context7',
    readonly: false,
    conflictSources: [],
    effective: true,
    command: 'npx',
    args: ['-y', '@upstash/context7-mcp'],
    enabled: true,
    description: '实时检索开源库与框架官方文档。',
    addedAt: iso(60 * 24 * 9),
  },
];

export const DEMO_BOT_GROUPS = [
  {
    id: 'bg-arch-squad',
    name: '核心架构评审群',
    description: '小管家主持，代码审查官与运维守卫者协作评估改动影响。',
    status: 'active',
    members: [
      {
        id: 'm-main',
        profile_id: 'steward-main',
        name: '小管家',
        role: 'moderator',
        avatar_emoji: '🤖',
        avatar_color: '#1456f0',
      },
      {
        id: 'm-code',
        profile_id: 'steward-code',
        name: '代码审查官',
        role: 'member',
        avatar_emoji: '🛡️',
        avatar_color: '#0f766e',
      },
      {
        id: 'm-ops',
        profile_id: 'steward-ops',
        name: '运维守卫者',
        role: 'member',
        avatar_emoji: '⚙️',
        avatar_color: '#d97706',
      },
    ],
    message_count: 3,
    last_message_at: iso(18),
    created_at: iso(60 * 24 * 10),
    updated_at: iso(18),
  },
];
