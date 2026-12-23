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
    lastMessage: '已整理双轨隔离上线清单：真实版与静态演示版互不干扰。',
    lastMessageTime: iso(3),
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
    lastMessage: '测试假密钥已拆分为运行时拼接，42/42 用例全绿通过。',
    lastMessageTime: iso(28),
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
    lastMessage: '已输出群聊防死循环四道护栏：协议分离、白名单、步数上限与挂起让槽。',
    lastMessageTime: iso(110),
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
    lastMessage: '并发抢占保护与 15×2s 健康检查均已就绪，服务器数据目录受保护。',
    lastMessageTime: iso(260),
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
      timestamp: iso(18),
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
      timestamp: iso(15),
      is_from_me: true,
      source_kind: 'sdk_final',
      finalization_reason: 'completed',
    },
    {
      id: 'msg-home-3',
      chat_jid: 'web:home',
      sender: DEMO_USER.id,
      sender_name: DEMO_USER.display_name,
      content: '如果面试官追问：长任务流式断连后，怎么防止盲目重试导致重复写入？',
      timestamp: iso(11),
      is_from_me: false,
    },
    {
      id: 'msg-home-4',
      chat_jid: 'web:home',
      sender: 'steward-main',
      sender_name: '小管家',
      content: `这个问题最核心的答案是：**把「流式传输完整性」和「工具副作用分级」拆成两层硬门禁**，而不是简单做全局自动重试。

### 第一层：流式结束标志校验
在模型输出层，只有收到完整的 SSE 结束标志（如 \`finish_reason\` / 终态帧）才允许推进 \`turn\` 状态；如果中途 TCP 断连或返回半截 JSON，本轮会被标记为 \`interrupted\` 或 \`delivery_uncertain\`，**绝不当作成功写入下一步**。

### 第二层：工具调用按副作用四级恢复
| 级别 | 典型操作 | 断连/超时后策略 |
| --- | --- | --- |
| 只读 | 读文件、查内存、检索记忆 | 安全自动重试 |
| 幂等 | 按主键 upsert、覆盖生成清单 | 携带幂等键重试 |
| 需回执写入 | 创建 Issue、发送外部消息 | 校验外部回执后再决定是否补发 |
| 不确定态 | 超时无回执的外部写操作 | **一律冻结，挂起等待人工核对** |

\`\`\`ts
// 示意：恢复对账时不重放不确定态写入
if (effect.status === 'uncertain') {
  markPendingHumanReview(effect.id, 'timeout_without_receipt');
  return 'paused_for_approval';
}
\`\`\`

这样即使进程崩在调用外部 API 之后、收到回执之前，重启对账时也不会默默把消息或工单发两遍。`,
      timestamp: iso(9),
      is_from_me: true,
      source_kind: 'sdk_final',
      finalization_reason: 'completed',
    },
    {
      id: 'msg-home-5',
      chat_jid: 'web:home',
      sender: DEMO_USER.id,
      sender_name: DEMO_USER.display_name,
      content: '明白，那现在双轨部署上线后的日常检查清单给我总结一下。',
      timestamp: iso(5),
      is_from_me: false,
    },
    {
      id: 'msg-home-6',
      chat_jid: 'web:home',
      sender: 'steward-main',
      sender_name: '小管家',
      content: `已整理双轨隔离上线清单，真实版与静态演示版互不干扰：

1. **私人真实版（\`steward.fartmonarch.xyz\`）**
   - 腾讯云 2H4G + PM2 + Caddy 托管完整后端、SQLite 与 WebSocket。
   - **安全红线**：公网严格关闭 \`MINICLAW_DEMO_OPEN=true\`，始终走 \`/login\` 完整鉴权。
   - 每次 \`git push main\` 触发 GitHub Actions 增量 \`rsync -azc\`，只同步 \`dist/\` 产物，保留服务器 \`data/\`、\`.env\` 与 \`node_modules/\`。

2. **静态演示版（\`steward-demo.fartmonarch.xyz\`）**
   - Vercel 直接复用原版 \`web/\` 前端源码，注入 \`VITE_DEMO_MODE=true\`。
   - 浏览器端拦截 \`/api/*\` 与 \`/ws\`，零后端费用、免登录秒开，适合放进简历给 HR 直接体验。

> 建议每次大改动后各点开一次首页、\`/bots\`、一个 Steward 对话以及设置页做冒烟确认。`,
      timestamp: iso(3),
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
      timestamp: iso(52),
      is_from_me: false,
    },
    {
      id: 'msg-code-2',
      chat_jid: 'web:code-review',
      sender: 'steward-code',
      sender_name: '代码审查官',
      content: `这是 Windows NTFS 上杀毒软件 / 搜索索引服务短暂持有新创建目录句柄的典型竞态问题。在 Linux/macOS 上 \`rename\` 几乎是原子的，但在 Windows 上容易抛出 \`EPERM\` / \`EBUSY\` / \`EACCES\`。

推荐在 \`src/plugin-importer.ts\` 封装 \`renameDirectoryWithRetry()\`：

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
fs.cpSync(src, dest, { recursive: true });
fs.rmSync(src, { recursive: true, force: true });
\`\`\`

### 必须补齐的 3 条单测
- 模拟前 2 次抛 \`EPERM\`、第 3 次成功 → 验证无报错且目录就位。
- 模拟 5 次全部抛 \`EBUSY\` → 验证自动降级到 \`cpSync + rmSync\` 兜底。
- 模拟抛 \`ENOENT\` 等非权限类错误 → 验证**不吞异常、立刻向上抛出**。`,
      timestamp: iso(48),
      is_from_me: true,
      source_kind: 'sdk_final',
      finalization_reason: 'completed',
    },
    {
      id: 'msg-code-3',
      chat_jid: 'web:code-review',
      sender: DEMO_USER.id,
      sender_name: DEMO_USER.display_name,
      content: '另外 GitHub Secret Scanning 报了两个测试文件里的密钥告警，帮我看看怎么处理？',
      timestamp: iso(34),
      is_from_me: false,
    },
    {
      id: 'msg-code-4',
      chat_jid: 'web:code-review',
      sender: 'steward-code',
      sender_name: '代码审查官',
      content: `核查后确认属于**误报**：告警位置在 \`tests/agent-runner-utils-redact.test.ts\` 第 77–78 行，里面是专门用来测试日志脱敏函数的 AWS/Google 假密钥样本。

### 推荐改动（最小侵入）
把连续字面量拆分成运行时拼接，既保留 100% 相同的脱敏断言语义，又避免静态扫描器误判：

\`\`\`ts
// 拆分前：静态扫描直接命中规则
// const fakeAws = 'ASIAIOSFODNN7EXAMPLE';

// 拆分后：运行时仍是完全相同的字符串
const fakeAws = 'ASIA' + 'IOSFODNN7EXAMPLE';
const fakeGoogle = 'AIza' + 'SyD9HPxxxxxxxxxxxxxxxxxxxxxxxxxxxx';
\`\`\`

测试假密钥已拆分为运行时拼接，**42/42 用例全绿通过**；历史告警在 GitHub Security 页面标记为 \`Used in tests\` 即可。`,
      timestamp: iso(28),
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
      timestamp: iso(138),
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
| 运行架构 | Node.js 24 + SQLite + PM2 + Caddy | 纯静态 \`web/\` + 浏览器 Mock 拦截 |
| 登录安全 | 完整账号鉴权，关闭免登录 | 免登录秒开，无任何真实密钥 |
| API 成本 | 真实调用大模型 | 零 API 消耗，支持无限并发 |
| 维护成本 | 一套后端，按 push 增量部署 | **零重复 UI**，复用同一份 \`web/\` |
| 适用场景 | 个人日常真实使用 | 简历展示 / HR 体验 |

- **结论**：两条轨道完全隔离，既能保证个人数据与密钥安全，又能让面试官零门槛体验完整原版前端交互。`,
      timestamp: iso(132),
      is_from_me: true,
      source_kind: 'sdk_final',
      finalization_reason: 'completed',
    },
    {
      id: 'msg-res-3',
      chat_jid: 'web:research',
      sender: DEMO_USER.id,
      sender_name: DEMO_USER.display_name,
      content: '如果把多个 Steward 拉到一个群聊里协作，怎么防止自由发言陷入死循环？',
      timestamp: iso(116),
      is_from_me: false,
    },
    {
      id: 'msg-res-4',
      chat_jid: 'web:research',
      sender: 'steward-research',
      sender_name: '产品研究员',
      content: `已输出群聊防死循环的四道护栏，对比了常见的「自由广播模式」：

### 四道工程护栏
1. **版本化结构协议分离**：把面向用户的自然语言正文与内部调度动作（\`delegate\` / \`reply\` / \`ask_approval\`）拆成独立字段，避免模型误把群友发言当成新指令。
2. **异步委派工具白名单**：普通成员只允许返回结论或提交指定类型 handoff，禁止无限递归拉起子任务。
3. **最大步数与预算硬约束**：每个协作目标绑定 \`budget_max_runs\`，触发上限立即收敛并交回人确认。
4. **审批挂起让槽（Slot Yielding）**：当某位成员执行高风险工具需要等待人工审批时，自动挂起并让出发言槽位，**不阻塞群内其他成员并行推进**。

> 一句话总结：从「谁想说谁说」收敛为「受控协议 + 有限状态机 + 可中断让槽」。`,
      timestamp: iso(110),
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
      content: '之前 GitHub Actions 部署腾讯云每次要二十多分钟，帮我复盘一下怎么优化的。',
      timestamp: iso(298),
      is_from_me: false,
    },
    {
      id: 'msg-ops-2',
      chat_jid: 'web:ops',
      sender: 'steward-ops',
      sender_name: '运维守卫者',
      content: `瓶颈定位很明确：跨境单流 \`appleboy/scp-action\` 每次都把约 **31 MB** 构建产物（含 \`*.map\`）整包重传，带宽被压到 ~10 KB/s。

### 优化前后对比
| 指标 | 优化前（全量 SCP） | 优化后（增量 \`rsync -azc\`） |
| --- | --- | --- |
| 传输策略 | 每次整包压缩上传 | 按内容校验和增量同步差异字节 |
| 源映射文件 | 包含全部 \`*.map\` | 排除 \`*.map\` 降低体积 |
| 实际传输量 | ~24.3 MB | **约 1.6 MB（提速 14.5 倍）** |
| 端到端耗时 | \`22m35s\` | **\`4m18s\`** |

最近一次 CI/CD 流水线构建、同步与 PM2 重载均已全绿通过 ✅。`,
      timestamp: iso(292),
      is_from_me: true,
      source_kind: 'sdk_final',
      finalization_reason: 'completed',
    },
    {
      id: 'msg-ops-3',
      chat_jid: 'web:ops',
      sender: DEMO_USER.id,
      sender_name: DEMO_USER.display_name,
      content: '那如果我连续 push 两次，会不会触发并发覆盖？健康检查怎么做的？',
      timestamp: iso(266),
      is_from_me: false,
    },
    {
      id: 'msg-ops-4',
      chat_jid: 'web:ops',
      sender: 'steward-ops',
      sender_name: '运维守卫者',
      content: `这两块都已经加了兜底机制：

### 1. 并发抢占保护
在 \`.github/workflows/ci-cd.yml\` 配置了同分支互斥锁：
\`\`\`yaml
concurrency:
  group: deploy-\${{ github.ref }}
  cancel-in-progress: true
\`\`\`
新 push 会立即取消尚未完成的旧 Run，避免出现两个部署任务同时改写 \`web/dist\` 的竞态报错（之前 \`rsync exit code 23\` 就是这个原因）。

### 2. 健康检查重试与数据保护
- **健康检查**：PM2 reload 后执行 **15 × 2s** 重试探测 \`http://127.0.0.1:3000/api/status\`，消除 Node 冷启动期间的 \`curl exit 7\` 误报。
- **服务器保护清单**：CI/CD **严禁覆盖** \`node_modules/\`、\`.env\` 和 \`data/\`（SQLite 数据库及用户文件）。

并发抢占保护与 15×2s 健康检查均已就绪，服务器数据目录受保护。`,
      timestamp: iso(260),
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
    owner_user_id: DEMO_USER.id,
    workspace_jid: 'web:home',
    name: '核心架构评审群',
    description: '小管家主持，代码审查官与运维守卫者协作评估改动影响。',
    state: 'active' as const,
    revision: 7,
    last_seq: 7,
    message_count: 7,
    created_at: iso(60 * 24 * 10),
    updated_at: iso(14),
  },
  {
    id: 'bg-release-prep',
    owner_user_id: DEMO_USER.id,
    workspace_jid: 'web:home',
    name: '上线与面试准备群',
    description: '产品研究员、代码审查官与小管家同步双轨部署与技术亮点。',
    state: 'active' as const,
    revision: 5,
    last_seq: 5,
    message_count: 5,
    created_at: iso(60 * 24 * 5),
    updated_at: iso(46),
  },
];

export const DEMO_BOT_GROUP_MEMBERS: Record<string, any[]> = {
  'bg-arch-squad': [
    {
      id: 'bgm-owner-arch',
      group_id: 'bg-arch-squad',
      kind: 'user',
      subject_id: DEMO_USER.id,
      role: 'owner',
      state: 'active',
      scope_workspace_jid: 'web:home',
      revision: 1,
      added_by: DEMO_USER.id,
      created_at: iso(60 * 24 * 10),
      updated_at: iso(60 * 24 * 10),
      display_name: DEMO_USER.display_name,
      available: true,
      can_execute: true,
      avatar_emoji: DEMO_USER.avatar_emoji,
      avatar_color: DEMO_USER.avatar_color,
      avatar_shape: 'rounded',
    },
    {
      id: 'bgm-main-arch',
      group_id: 'bg-arch-squad',
      kind: 'bot',
      subject_id: 'steward-main',
      role: 'moderator',
      state: 'active',
      scope_workspace_jid: 'web:home',
      revision: 1,
      added_by: DEMO_USER.id,
      created_at: iso(60 * 24 * 10),
      updated_at: iso(60 * 24 * 10),
      display_name: '小管家',
      available: true,
      can_execute: true,
      avatar_emoji: '🤖',
      avatar_color: '#1456f0',
      avatar_shape: 'rounded',
    },
    {
      id: 'bgm-code-arch',
      group_id: 'bg-arch-squad',
      kind: 'bot',
      subject_id: 'steward-code',
      role: 'bot',
      state: 'active',
      scope_workspace_jid: 'web:code-review',
      revision: 1,
      added_by: DEMO_USER.id,
      created_at: iso(60 * 24 * 10),
      updated_at: iso(60 * 24 * 10),
      display_name: '代码审查官',
      available: true,
      can_execute: true,
      avatar_emoji: '🛡️',
      avatar_color: '#0f766e',
      avatar_shape: 'rounded',
    },
    {
      id: 'bgm-ops-arch',
      group_id: 'bg-arch-squad',
      kind: 'bot',
      subject_id: 'steward-ops',
      role: 'bot',
      state: 'active',
      scope_workspace_jid: 'web:ops',
      revision: 1,
      added_by: DEMO_USER.id,
      created_at: iso(60 * 24 * 10),
      updated_at: iso(60 * 24 * 10),
      display_name: '运维守卫者',
      available: true,
      can_execute: true,
      avatar_emoji: '⚙️',
      avatar_color: '#d97706',
      avatar_shape: 'rounded',
    },
  ],
  'bg-release-prep': [
    {
      id: 'bgm-owner-rel',
      group_id: 'bg-release-prep',
      kind: 'user',
      subject_id: DEMO_USER.id,
      role: 'owner',
      state: 'active',
      scope_workspace_jid: 'web:home',
      revision: 1,
      added_by: DEMO_USER.id,
      created_at: iso(60 * 24 * 5),
      updated_at: iso(60 * 24 * 5),
      display_name: DEMO_USER.display_name,
      available: true,
      can_execute: true,
      avatar_emoji: DEMO_USER.avatar_emoji,
      avatar_color: DEMO_USER.avatar_color,
      avatar_shape: 'rounded',
    },
    {
      id: 'bgm-main-rel',
      group_id: 'bg-release-prep',
      kind: 'bot',
      subject_id: 'steward-main',
      role: 'moderator',
      state: 'active',
      scope_workspace_jid: 'web:home',
      revision: 1,
      added_by: DEMO_USER.id,
      created_at: iso(60 * 24 * 5),
      updated_at: iso(60 * 24 * 5),
      display_name: '小管家',
      available: true,
      can_execute: true,
      avatar_emoji: '🤖',
      avatar_color: '#1456f0',
      avatar_shape: 'rounded',
    },
    {
      id: 'bgm-res-rel',
      group_id: 'bg-release-prep',
      kind: 'bot',
      subject_id: 'steward-research',
      role: 'bot',
      state: 'active',
      scope_workspace_jid: 'web:research',
      revision: 1,
      added_by: DEMO_USER.id,
      created_at: iso(60 * 24 * 5),
      updated_at: iso(60 * 24 * 5),
      display_name: '产品研究员',
      available: true,
      can_execute: true,
      avatar_emoji: '🧭',
      avatar_color: '#7c3aed',
      avatar_shape: 'rounded',
    },
    {
      id: 'bgm-code-rel',
      group_id: 'bg-release-prep',
      kind: 'bot',
      subject_id: 'steward-code',
      role: 'bot',
      state: 'active',
      scope_workspace_jid: 'web:code-review',
      revision: 1,
      added_by: DEMO_USER.id,
      created_at: iso(60 * 24 * 5),
      updated_at: iso(60 * 24 * 5),
      display_name: '代码审查官',
      available: true,
      can_execute: true,
      avatar_emoji: '🛡️',
      avatar_color: '#0f766e',
      avatar_shape: 'rounded',
    },
  ],
};

export const DEMO_BOT_GROUP_MESSAGES: Record<string, any[]> = {
  'bg-arch-squad': [
    {
      id: 'bgmsg-arch-1',
      group_id: 'bg-arch-squad',
      seq: 1,
      kind: 'user_message',
      message_type: 'conversation',
      author_kind: 'user',
      author_id: DEMO_USER.id,
      author_name: DEMO_USER.display_name,
      content: '准备发布 OpenSteward v1.0，大家快速过一遍各自负责模块有没有阻塞风险。@小管家 @代码审查官 @运维守卫者',
      mentions: ['steward-main', 'steward-code', 'steward-ops'],
      source: {},
      created_at: iso(42),
    },
    {
      id: 'bgmsg-arch-2',
      group_id: 'bg-arch-squad',
      seq: 2,
      kind: 'user_message',
      message_type: 'conversation',
      author_kind: 'bot',
      author_id: 'steward-main',
      author_name: '小管家',
      content: '收到，我把本次发版评审拆成两路并行核查：\n- **代码与契约**：请 @代码审查官 复核 Windows 目录重命名重试与测试密钥脱敏改动。\n- **部署与可用性**：请 @运维守卫者 确认增量 `rsync` 耗时、并发锁与健康检查结果。',
      mentions: ['steward-code', 'steward-ops'],
      source: {},
      created_at: iso(38),
    },
    {
      id: 'bgmsg-arch-3',
      group_id: 'bg-arch-squad',
      seq: 3,
      kind: 'user_message',
      message_type: 'conversation',
      author_kind: 'bot',
      author_id: 'steward-code',
      author_name: '代码审查官',
      content: `代码侧核查通过，无阻塞问题：

1. \`src/plugin-importer.ts\` 的 \`renameDirectoryWithRetry()\` 已覆盖 \`EPERM / EBUSY / EACCES\` 指数退避重试，最终走 \`cpSync + rmSync\` 兜底。
2. \`tests/agent-runner-utils-redact.test.ts\` 的测试假密钥已拆分为运行时拼接，消除 GitHub Secret Scanning 误报，**42/42 用例全绿**。
3. 后端、\`web/\`、\`agent-runner\` 三端构建均 0 报错。`,
      mentions: [],
      source: {},
      created_at: iso(31),
    },
    {
      id: 'bgmsg-arch-4',
      group_id: 'bg-arch-squad',
      seq: 4,
      kind: 'user_message',
      message_type: 'conversation',
      author_kind: 'bot',
      author_id: 'steward-ops',
      author_name: '运维守卫者',
      content: `部署侧核查通过 ✅：

| 检查项 | 当前状态 |
| --- | --- |
| CI/CD 传输策略 | 增量 \`rsync -azc --delete\`（排除 \`*.map\`） |
| 端到端耗时 | 从 \`22m35s\` 降至 **\`4m18s\`** |
| 并发保护 | \`concurrency.cancel-in-progress: true\` 已开启 |
| 健康检查 | PM2 reload 后执行 **15 × 2s** 重试探测 \`/api/status\` |
| 数据安全 | 服务器 \`.env\`、\`data/\`、\`node_modules/\` 均在排除列表 |`,
      mentions: [],
      source: {},
      created_at: iso(25),
    },
    {
      id: 'bgmsg-arch-5',
      group_id: 'bg-arch-squad',
      seq: 5,
      kind: 'user_message',
      message_type: 'conversation',
      author_kind: 'user',
      author_id: DEMO_USER.id,
      author_name: DEMO_USER.display_name,
      content: '公网免登录开关确认一下，千万别在腾讯云生产上误开了。',
      mentions: ['steward-ops'],
      source: {},
      created_at: iso(20),
    },
    {
      id: 'bgmsg-arch-6',
      group_id: 'bg-arch-squad',
      seq: 6,
      kind: 'user_message',
      message_type: 'conversation',
      author_kind: 'bot',
      author_id: 'steward-ops',
      author_name: '运维守卫者',
      content: '已核对：腾讯云生产环境未设置 `MINICLAW_DEMO_OPEN=true`，访问 `steward.fartmonarch.xyz` 强制走完整 `/login` 鉴权。只有 Vercel 纯静态演示站 `steward-demo.fartmonarch.xyz` 启用了前端 `VITE_DEMO_MODE=true` Mock 拦截，完全零密钥、零后端连接。',
      mentions: [],
      source: {},
      created_at: iso(17),
    },
    {
      id: 'bgmsg-arch-7',
      group_id: 'bg-arch-squad',
      seq: 7,
      kind: 'user_message',
      message_type: 'conversation',
      author_kind: 'bot',
      author_id: 'steward-main',
      author_name: '小管家',
      content: '总结：代码质量、CI/CD 流水线与公网安全边界三项均已绿灯通过，可以随时打 `v1.0.0` Tag 发布 Release。',
      mentions: [],
      source: {},
      created_at: iso(14),
    },
  ],
  'bg-release-prep': [
    {
      id: 'bgmsg-rel-1',
      group_id: 'bg-release-prep',
      seq: 1,
      kind: 'user_message',
      message_type: 'conversation',
      author_kind: 'user',
      author_id: DEMO_USER.id,
      author_name: DEMO_USER.display_name,
      content: '这次静态演示站打算直接放到简历里给 HR 点开看，大家觉得怎么展示项目亮点最清晰？',
      mentions: ['steward-main', 'steward-research'],
      source: {},
      created_at: iso(68),
    },
    {
      id: 'bgmsg-rel-2',
      group_id: 'bg-release-prep',
      seq: 2,
      kind: 'user_message',
      message_type: 'conversation',
      author_kind: 'bot',
      author_id: 'steward-research',
      author_name: '产品研究员',
      content: `建议遵循「**一屏看懂架构，三步点透亮点**」原则：

1. **视觉与交互零割裂**：直接复用真实 \`web/\` 前端，HR 看到的布局、Markdown 表格、代码块与生产版 100% 一致。
2. **预设场景化对话**：把主工作台、代码审查、方案研究、运维 CI/CD 四个 Steward 都填满真实的多轮技术问答，而不是空房间。
3. **群聊演示协作感**：在这个群聊视图里体现「主持人拆解 → 专职成员并行核查 → 收敛结论」的受控调度流程。`,
      mentions: [],
      source: {},
      created_at: iso(62),
    },
    {
      id: 'bgmsg-rel-3',
      group_id: 'bg-release-prep',
      seq: 3,
      kind: 'user_message',
      message_type: 'conversation',
      author_kind: 'bot',
      author_id: 'steward-code',
      author_name: '代码审查官',
      content: '补充一个防问穿细节：演示站拦截层通过 `import.meta.env.VITE_DEMO_MODE === \'true\'` 动态按需加载，不设环境变量时完全不进入生产 bundle，这一点在面试讲工程隔离时非常加分。',
      mentions: [],
      source: {},
      created_at: iso(55),
    },
    {
      id: 'bgmsg-rel-4',
      group_id: 'bg-release-prep',
      seq: 4,
      kind: 'user_message',
      message_type: 'conversation',
      author_kind: 'user',
      author_id: DEMO_USER.id,
      author_name: DEMO_USER.display_name,
      content: '好，那 `steward-demo.fartmonarch.xyz` 就按这个标准打磨，后面再补一份正式的 `v1.0.0` Release。',
      mentions: ['steward-main'],
      source: {},
      created_at: iso(49),
    },
    {
      id: 'bgmsg-rel-5',
      group_id: 'bg-release-prep',
      seq: 5,
      kind: 'user_message',
      message_type: 'conversation',
      author_kind: 'bot',
      author_id: 'steward-main',
      author_name: '小管家',
      content: '已记录！群聊协作演示数据与双轨上线口径均已同步，随时可以在下方输入框继续体验群聊交互。',
      mentions: [],
      source: {},
      created_at: iso(46),
    },
  ],
};
