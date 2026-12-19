# OpenSteward

<p align="center">
  <strong>自托管个人 AI 助手与多智能体团队工作台</strong><br/>
  Self-hosted Personal AI Assistant &amp; Multi-Agent Runtime Workbench
</p>

**OpenSteward** 是一套基于 **OpenDot (MIT License)** 源码衍生与二次重构的云端 / 本地双栈 Personal Agent 工作台。它完整覆盖 **Web 桌面端、移动端（PWA 自适应）与 Electron 桌面端**，内置多角色群聊编排、Durable 长任务、多层记忆治理、Skills / MCP / Plugin 能力装配、Host / Docker 双执行边界及可观测评测体系。

---

## 核心特性

### 1. Conversation-First 多端工作台（Desktop / Mobile / Electron）
- **Web 桌面端 & 移动端 PWA**：基于 React 19 + Tailwind CSS v4 + Radix UI + Zustand 构建，完整支持 Markdown / 代码高亮 / Mermaid / KaTeX 渲染与 WebSocket 实时流式卡片。
- **Electron 桌面外壳**：基于 Main / Preload 进程隔离，支持桌面打包与本地权限交互。
- **免登录 Demo 模式**：支持本机回环地址一键免登录体验完整工作台。

### 2. 执行内核解耦与多源能力装配
- **双运行时适配**：支持 Claude Agent SDK 与 Pi Runtime（含 Pi Durable 长任务运行时）抽象适配，统一会话与流式事件协议。
- **多渠道与连接池**：支持 Web、飞书、Telegram、QQ、钉钉、Discord、微信等接入与多账号路由。
- **能力装配（Skills / MCP / Plugin）**：支持多层优先级合并、有效能力预览与工具调用审批链路。

### 3. 长任务可靠性与多角色协作
- **Group Queue 并发调度**：会话内严格 FIFO 串行、跨会话并发上限控制与失败退避重试。
- **渠道可靠性状态机**：`Inbox → Turn → Outbox` 持久化状态机，配合断线对账与流式卡片恢复。
- **Bot 群聊与 Handoff**：支持多 Bot 协同讨论、结构化委派与任务移交。
- **Durable 幂等与精确内容审批**：输入账本去重防重放，高危工具调用冻结并经人工精确审批后执行。

### 4. 安全隔离与分层记忆
- **Host / Docker 双执行边界**：管理员主工作区支持 Host 高速直跑，隔离工作区通过容器与只读挂载白名单收敛风险。
- **Workspace Memory v2**：支持分层工作区记忆、版本并发校验与 Mem0 外部边界隔离。
- **权限与安全**：身份认证、资源 ACL 分层判定、密钥加密存储与输入校验。

---

## 整体架构

```mermaid
flowchart TD
    subgraph Clients["多端交互层"]
        Web["Web 桌面端 / Mobile PWA<br/>(web/ · React 19 + Vite)"]
        Desktop["Electron 桌面外壳<br/>(electron/ · Main/Preload)"]
        IM["外部 IM 渠道<br/>(飞书 / Telegram / QQ / Discord ...)"]
    end

    subgraph Core["主控后端服务 (src/ · Node.js + Hono + ws)"]
        API["HTTP API / WebSocket Upgrade"]
        Auth["认证 / ACL / 限流路由"]
        Queue["Group Queue<br/>(会话串行 / 并发上限 / 重试)"]
        Reliability["Inbox / Turn / Outbox<br/>& Durable 幂等账本"]
        Memory["Workspace Memory v2<br/>& 能力装配 (Skills/MCP/Plugin)"]
        DB[("SQLite (WAL)<br/>Schema 版本迁移与备份")]
    end

    subgraph Runtime["执行运行时 (container/agent-runner/)"]
        Host["Host 模式子进程"]
        Docker["Docker 隔离容器沙盒"]
    end

    Web & Desktop --> API
    IM --> Reliability
    API --> Auth --> Queue
    Queue --> Reliability
    Queue --> Memory
    Queue --> Host & Docker
    Core --> DB
```

---

## 目录结构

```text
OpenSteward/
├── src/                      # 主控后端（Hono HTTP、WebSocket、SQLite、Group Queue、路由与运行时编排）
├── web/                      # 前端应用（桌面端 + 移动端 PWA，React 19 + Tailwind CSS v4 + Zustand）
├── container/agent-runner/   # Agent 执行器（支持 Host 子进程与 Docker 容器双模式）
├── electron/                 # Electron 桌面端外壳（Main / Preload 隔离与打包配置）
├── shared/                   # 跨工程共享协议与事件类型定义
├── apps/                     # 附属服务（如 smart-home MCP 示例）
├── config/                   # 配置文件与默认策略
├── scripts/                  # 构建、烟雾测试与工具脚本
├── eval/                     # 隔离对照评测脚本
├── tests/                    # 单元、集成与恢复夹具测试
├── DESIGN.md                 # 设计系统与信息架构说明
├── DEMO.md                   # 本地 Demo 免登录模式说明
├── SECURITY.md               # 安全边界说明
└── LICENSE                   # MIT License
```

---

## 快速开始

### 环境要求
- **Node.js** `>= 22.19.0`（推荐 Node 24 LTS；依赖内置 `node:sqlite` 与原生 HTTP `upgrade` 握手，请使用 Node 而非 Bun）
- **npm**（随 Node 附带）
- **Docker**（可选：仅当工作区启用容器隔离执行模式时需要）

### 1. 安装依赖

```bash
npm install
npm --prefix web install
npm --prefix container/agent-runner install
```

### 2. 构建全部产物

```bash
npm run build:all
```

### 3. 启动服务

```bash
# 生产式单进程启动（默认监听 http://127.0.0.1:3000，托管 web/dist）
npm start
```

#### 本地 Demo 免登录启动

参考 [`DEMO.md`](DEMO.md)，在本机回环地址开启免登录演示模式：

```bash
# macOS / Linux
MINICLAW_DEMO_OPEN=true PROVIDER_SETUP_SKIPPED=true npm start

# Windows PowerShell
$env:MINICLAW_DEMO_OPEN="true"; $env:PROVIDER_SETUP_SKIPPED="true"; npm start
```

#### 开发模式（前后端热更新）

```bash
npm run dev:all
```

---

## 常用脚本

| 命令 | 说明 |
| :--- | :--- |
| `npm run build:all` | 并行编译后端（`dist/`）、前端（`web/dist/`）与 `agent-runner` |
| `npm start` | 启动主控后端并托管静态前端（默认端口 `3000`） |
| `npm run dev:all` | 启动后端热重载与 Vite 前端开发服务（`5173`） |
| `npm run typecheck` | 运行 TypeScript 类型检查 |
| `npm test` | 运行 Vitest 测试套件 |
| `npm run desktop:dev` | 构建并启动 Electron 桌面外壳 |
| `npm run desktop:package` | 构建全部产物并打包桌面安装器 |

---

## 开源协议与致谢

本项目基于 **[OpenDot](https://github.com/helsome/OpenDot)**（MIT License）源码衍生与二次重构，保留原仓库 [`LICENSE`](LICENSE) 版权声明与协议约束。

- **License**: [MIT](LICENSE)
