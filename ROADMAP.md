# OpenSteward Roadmap & Human Acceptance Gate

**OpenSteward** 是一个自托管、面向长任务与高可控性的 Personal Agent 运行时与工作台。  
本项目采用 **里程碑驱动 + 人工验收门禁（Human Acceptance Gate）** 的演进方式：每个里程碑在合入主分支 / 提交至公开仓库前，必须通过自动化验证与人工验收清单。

---

## Phase 1：Core Runtime MVP（核心运行时闭环）

### Milestone 1（M1）：工程骨架 + 并发调度 + 上下文预算与记忆
> 目标：跑通最小端到端对话闭环，落地会话并发治理与上下文预算控制。

- **核心交付模块**
  - 工程外壳：`package.json`、`tsconfig.json`、SQLite Schema 初始化（`workspaces` / `sessions` / `messages` / `memories`）、Hono HTTP + `ws` 流式推送、极简单页控制台
  - **模块 A**：`src/core/group-queue.ts` — 同 Session 严格串行、跨 Session 最大并发限制、指数退避重试
  - **模块 B**：`src/core/prompt-budget.ts` & `src/core/memory-store.ts` — 分层优先级组装与 Token 预算动态裁剪
- **自动化验证命令**
  - `npm run typecheck`
  - `npm test`（覆盖 Group Queue 并发/重试单测、Prompt 预算裁剪单测）
- **人工验收清单（验收全部打勾后再 Commit）**
  - [x] 本地执行 `npm run dev` 后，访问 `http://127.0.0.1:3000` 可正常打开控制台并完成至少 1 轮流式对话
  - [x] `npm run typecheck` 与 `npm test` 全部通过（0 报错）
  - [x] 已走读并理解 `src/core/group-queue.ts` 的串行锁、并发槽位与退避重试逻辑
  - [x] 已走读并理解 `src/core/prompt-budget.ts` 的注入优先级与历史滑动窗口裁剪逻辑
  - [x] 确认 `.env`、本地 `data/` 数据库文件已被 `.gitignore` 正确忽略，无任何 API Key 泄露风险
- **建议 Commit Message**：`feat(core): bootstrap runtime with GroupQueue and PromptBudgetManager`

---

### Milestone 2（M2）：高危工具审批（HITL）+ 幂等执行账本（Durable Ledger）
> 目标：建立可信的工具调用边界，防止高危误操作与崩溃重试导致的重复副作用。

- **核心交付模块**
  - **模块 C**：`src/core/tool-policy.ts` — 工具风险分级（只读自动放行 / 写与高危挂起审批）
  - **模块 C**：`src/core/durable-ledger.ts` — 基于 `(turnId, toolCallId, argsHash)` 的 SQLite 幂等账本与精确内容审批
  - 控制台审批卡片（批准 / 拒绝 / 查看精确参数摘要）
- **自动化验证命令**
  - `npm test`（覆盖高危拦截、参数篡改拒绝、重复执行命中幂等缓存单测）
- **人工验收清单（验收全部打勾后再 Commit）**
  - [ ] 在控制台触发只读工具（如查询文件/状态），无需确认直接返回结果
  - [ ] 在控制台触发高危工具（如写入/删除文件），执行流挂起并弹出人工审批卡片，点击“批准”后继续，“拒绝”则安全中止
  - [ ] 同一 `(turnId, toolCallId, argsHash)` 重复投递时直接复用账本结果，不产生重复副作用
  - [ ] 已走读并理解审批状态流转与防重放/防篡改哈希校验逻辑
- **建议 Commit Message**：`feat(safety): add HITL tool approval pipeline and durable idempotency ledger`

---

### Milestone 3（M3）：Inbox/Turn/Outbox 状态机 + 压测评测 + 文档收口
> 目标：补齐消息可靠投递与断线恢复，产出可复现的本地量化评测报告。

- **核心交付模块**
  - **模块 D**：`src/core/turn-state-machine.ts` — `inbox → turn → outbox` 持久化状态机与断线补发
  - 评测脚本：`scripts/benchmark.ts` — 一键输出并发零乱序率、崩溃恢复重复执行次数、Token 裁剪节省率、高危拦截率
  - 完整 `README.md`（架构图、状态机图、设计取舍 ADR、实测指标表）
- **自动化验证命令**
  - `npm test`
  - `npm run bench`
- **人工验收清单（验收全部打勾后再 Commit）**
  - [ ] 消息落盘、流式输出与刷新/断线重连恢复验证通过
  - [ ] 本地运行 `npm run bench` 并核对输出的真实指标已同步至 `README.md`
  - [ ] 已走读并理解 Turn 状态迁移表与异常兜底路径
  - [ ] 仓库根目录干净无临时文件，完成公开推送
- **建议 Commit Message**：`feat(reliability): add inbox-turn-outbox state machine, benchmarks, and docs`

---

## Phase 2：生态扩展与真实协议集成（长期演进）

### Milestone 4（M4）：标准 MCP Client 集成与插件能力发现
- [ ] 支持通过 `stdio` / `SSE` 连接外部标准 MCP Server
- [ ] 工具目录动态注册与风险策略自动映射
- [ ] 人工验收通过后 Commit

### Milestone 5（M5）：多渠道接入（飞书 / Webhook / CLI）
- [ ] 统一渠道适配器接口，复用 M3 的 Inbox/Outbox 状态机
- [ ] 多账号路由与 Workspace 归属隔离
- [ ] 人工验收通过后 Commit

---

## Phase 3：隔离执行与多 Agent 协作（长期演进）

### Milestone 6（M6）：Host / Docker 双执行边界
- [ ] 基于 Workspace 配置动态切换 Host 子进程与 Docker 容器沙盒
- [ ] 只读/读写目录挂载白名单与敏感环境变量过滤
- [ ] 人工验收通过后 Commit

### Milestone 7（M7）：Multi-Agent 群聊协作与可观测性面板
- [ ] 多 Agent 角色路由、Handoff 上下文移交与任务预算上限
- [ ] Token 用量统计、延迟追踪（TTFT / 总耗时）与成本告警
- [ ] 人工验收通过后 Commit
