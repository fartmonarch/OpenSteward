# OpenSteward

> **多智能体编排与记忆治理平台** —— 自托管 Personal Agent 运行时基础设施（基于 OpenDot 架构深研复现与模块化重构）。

面向长周期多角色协作场景，针对**模型切换返工、流式断连重放、上下文膨胀、跨工作区记忆污染、改动缺少验证**五大工程痛点，提供可复现、可测试、可观测的完整 Agent 运行时实现与 6 视图 Web 工作台。

---

## 系统架构

```mermaid
flowchart TD
    UI["6 视图 React 工作台<br/>(对话 / 群聊 / 能力装配 / 记忆治理 / 审批账本 / 可观测评测)"] --> API["Hono HTTP + WebSocket Server"]
    API --> GQ["GroupQueue<br/>同会话 FIFO 串行 + 全局并发上限 + 指数退避"]
    GQ --> RT["Runtime-Neutral 会话契约<br/>(prompt / steer / followUp / abort)"]
    RT --> RL["RateLimitRouter<br/>细分单模型 429 与账号级 401/403 平滑降级"]
    GQ --> CTX["上下文与多模态治理<br/>固定段序哈希 + 窗口预警熔断 + 截图有界单次池"]
    CTX --> MEM["结构化记忆与跨区授权<br/>fact/decision/lesson/todo + 召回快照冻结 + ID+版本授权"]
    GQ --> CAP["6 层能力装配器<br/>builtin→host→project→managed→workspace→plugin (RO)"]
    RT --> SSE["SSE 完整结束校验<br/>+ 4 级恢复策略 (uncertain_frozen)"]
    SSE --> HITL["HITL 精确哈希审批<br/>+ SQLite Durable 幂等账本"]
    API --> TEL["异步 Telemetry 导出器<br/>64 KiB 上限 + 3s 超时熔断 + 脱敏 + Trace 评分"]
```

---

## 5 大核心模块与源码索引

| 核心模块 | 解决的工程问题 | 源码位置 | 对应单测 |
| :--- | :--- | :--- | :--- |
| **执行内核解耦与六层能力装配** | 统一 `prompt / steer / followUp / abort` 与事件契约；区分单模型 vs 账号级限流；6 层固定优先级合并 Skill/MCP 同名冲突并输出全目录内容哈希与只读挂载清单 | [`runtime-contract.ts`](src/core/runtime-contract.ts)<br/>[`rate-limit-router.ts`](src/core/rate-limit-router.ts)<br/>[`capability-assembler.ts`](src/core/capability-assembler.ts) | [`runtime-and-capabilities.test.ts`](tests/runtime-and-capabilities.test.ts) |
| **模糊失败容错与多角色群聊编排** | SSE 完整 `[DONE]` / `finish_reason` 校验防截断误推进；4 级恢复策略（超时冻结 `uncertain_frozen`）；群聊 `v1` 结构协议分离正文与动作、委派白名单、步数硬约束、等审批让出发言槽 | [`sse-guard.ts`](src/core/sse-guard.ts)<br/>[`recovery-policy.ts`](src/core/recovery-policy.ts)<br/>[`group-orchestrator.ts`](src/core/group-orchestrator.ts) | [`orchestration-and-recovery.test.ts`](tests/orchestration-and-recovery.test.ts) |
| **上下文预算控制与多模态成本治理** | 声明式固定段序系统提示词与 `bundleHash` 自动重建常驻 Runner；按模型窗口占比预警/熔断；历史图片归档占位符 + 实时截图有界内存池单次注入用后擦除 | [`prompt-assembler.ts`](src/core/prompt-assembler.ts)<br/>[`prompt-budget.ts`](src/core/prompt-budget.ts)<br/>[`context-guard.ts`](src/core/context-guard.ts)<br/>[`multimodal-guard.ts`](src/core/multimodal-guard.ts) | [`context-and-multimodal.test.ts`](tests/context-and-multimodal.test.ts)<br/>[`prompt-budget.test.ts`](tests/prompt-budget.test.ts) |
| **分层结构化记忆与跨工作区防污染复用** | `fact / decision / lesson / todo` 四类建模、乐观锁并发校验、按 `turnId` 冻结召回快照、跨工作区零拷贝授权绑定 `entryId + grantedVersion`（修订即失效） | [`structured-memory.ts`](src/core/structured-memory.ts)<br/>[`memory-store.ts`](src/core/memory-store.ts) | [`structured-memory.test.ts`](tests/structured-memory.test.ts) |
| **异步可观测回流与隔离对照评测** | 64 KiB 字节上限 + 3s 超时熔断异步导出、敏感正文脱敏、排队/传输耗时拆分、反馈绑定 `traceId` 回流；无密钥隔离环境对照实验脚本 | [`telemetry.ts`](src/core/telemetry.ts)<br/>[`isolated-eval.ts`](scripts/isolated-eval.ts) | [`telemetry.test.ts`](tests/telemetry.test.ts) |

---

## 隔离对照评测实测结果

在无密钥隔离环境下执行 `npm run eval:isolated` 的真实对照结果：

| 实验维度 | 基线（Baseline） | 策略组（Treatment） | 结果 |
| :--- | :--- | :--- | :---: |
| **GroupQueue 并发调度** | 无锁并发（输出顺序 `2,3,4,5,1`，乱序=`true`） | GroupQueue 串行锁（输出顺序 `1,2,3,4,5`，乱序=`false`） | ✅ PASS |
| **上下文预算与多模态归档** | 全量直拼 `2629 tokens` + 4 张历史图未归档 | 预算裁剪后 `976 tokens`（**节省 62.9%**）+ 图片归档省 `3400 visual tokens` | ✅ PASS |
| **模糊失败恢复策略** | 盲目重试执行 `3` 次（存在重复写入风险） | 4 级策略执行 `1` 次后进入 `uncertain_frozen` | ✅ PASS |
| **群聊 v1 协议与约束** | 自由发言无白名单 / 无让槽 | 越权委派拦截=`true`，等审批让槽=`true` | ✅ PASS |

---

## 快速启动

要求：Node.js `>= 22.19.0`（内置 `node:sqlite`，推荐 Node 24 LTS）。

```bash
# 1. 安装前后端依赖
npm install
npm --prefix web install

# 2. 运行隔离对照评测与全量单测
npm run eval:isolated
npm test

# 3. 构建前后端并在单端口 3000 启动（默认 Mock 流式，配 .env 中的 LLM_API_KEY 即直连真实模型）
npm run build:all
npm start
```

打开浏览器访问 `http://127.0.0.1:3000` 即可体验完整的 **6 视图工作台**。

---

## 工程演进（Issue 驱动闭环）

- [Issue #1](https://github.com/fartmonarch/OpenSteward/issues/1): 执行内核解耦与六层多源能力装配
- [Issue #2](https://github.com/fartmonarch/OpenSteward/issues/2): 模糊失败容错与多角色群聊编排
- [Issue #3](https://github.com/fartmonarch/OpenSteward/issues/3): 上下文预算控制与多模态成本治理
- [Issue #4](https://github.com/fartmonarch/OpenSteward/issues/4): 分层结构化记忆与跨工作区防污染复用
- [Issue #5](https://github.com/fartmonarch/OpenSteward/issues/5): 异步可观测回流与隔离对照评测
- [Issue #6](https://github.com/fartmonarch/OpenSteward/issues/6): 对齐 OpenDot 风格的 6 视图工作台 UI
