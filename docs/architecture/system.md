# 系统架构

Codex Web 是一个本地优先、每个 Owner Server 实例单 Owner 的 Codex 工作台。Codex App Server 是 Codex account、Project、Thread 与 transcript 的权威边界。Owner Server 负责本机 admission、远程设备授权、业务网关和 App Server 生命周期。公共 Relay 可在内存中路由多个互相隔离的 Owner 节点；浏览器始终通过 Owner Gateway 访问业务能力，Relay 只验证节点接入并转发加密流量。

## 系统拓扑

```mermaid
flowchart LR
  App[Browser App]
  Owner[Owner Gateway / Server]
  Relay[Relay]
  Codex[Codex App Server]
  State[(Sibling .codex-web JSON)]
  Home[(Codex Home)]

  App -->|same-machine WebSocket| Owner
  App -->|E2EE WebSocket| Relay
  Relay -->|opaque encrypted frames| Owner
  Owner -->|JSON-RPC| Codex
  Owner --> State
  Codex --> Home
```

本机访问要求服务端验证 loopback peer、精确 Host 和 Origin，并以连接作用域的内存 admission 授权。远程访问需要 Owner 本机签发的一次性 enrollment、已登记设备和设备绑定的有效 session。Owner 使用本地 ECDSA 身份签署 Relay challenge；Relay 不持有共享接入 secret，也不验证 Owner 业务方法或存储对话内容、设备业务状态。完整认证契约见 [Owner 远程架构](owner-remote.md)。

## Workspace packages

| Package | 职责 | 主要依赖方向 |
| --- | --- | --- |
| `packages/app` | React/Vite 浏览器工作台、连接入口、Conversation 状态消费与展示 | `conversation`, `protocol`, `telemetry` |
| `packages/server` | Fastify Owner Gateway、Owner application、Codex App Server 管理与本机 remote state | `conversation`, `protocol`, `telemetry` |
| `packages/relay` | Bun/Hono WebSocket 路由及容量、连接生命周期管理 | `protocol`, `telemetry` |
| `packages/protocol` | Owner 与 Relay wire parser、验证、加密和共享契约 | `conversation`, `telemetry` |
| `packages/conversation` | 跨 Server 与 App 的类型化 Conversation model 和状态转换 | 无 workspace package 依赖 |
| `packages/telemetry` | 跨运行时 logger 和诊断错误契约 | 无 workspace package 依赖 |

应用 package 依赖共享契约包；共享契约包不反向依赖 App、Server 或 Relay。package manifest 是依赖关系的事实来源。

## Conversation 数据流

```mermaid
flowchart LR
  RPC[Codex App Server notifications]
  Adapter[Server Conversation adapter]
  Hub[Volatile EventHub]
  WS[Owner WebSocket]
  State[App Thread session + shared reducer]
  View[Presentation model + renderer]

  RPC --> Adapter --> Hub --> WS --> State --> View
```

打开 Thread 时，Owner 通过 App Server transcript API 读取快照并返回对应 watermark；App 从 watermark 之后订阅类型化 Conversation changes。Owner 只在内存保留有界 live event buffer；App session 通过共享 reducer 合并快照和增量，再将 UI-facing presentation model 交给 renderer。Owner 重启、cursor 失效或 buffer gap 时重新读取权威快照，不把原始 App Server DTO 直接交给页面。接口细节见 [Conversation 契约](../contracts/owner-conversation.zh-CN.md) 和 [前端边界](../frontend/README.zh-CN.md)。

## 数据与状态所有权

| 状态或数据 | 权威所有者 | 说明 |
| --- | --- | --- |
| Owner identity、设备、session、remote trust/settings | Codex Home 旁的 `.codex-web` JSON | Owner 授权和原子持久化；不存储 Codex account credentials。 |
| Conversation live changes | Owner EventHub 内存 | 有界、类型化 change；重启或 gap 后从 App Server snapshot 恢复。 |
| Project、Thread/archive state、transcript | Codex App Server 与 Codex Home | Owner 通过官方 App Server API 读取和修改，不复制到 Web state。 |
| Codex executable 和配置 | 用户安装的 Codex | Owner 从 `PATH` 启动并使用 effective Codex Home，不安装或更新 Codex。 |
| Owner 远程目标配置 | `.codex-web/remote-settings.json` | 缺文件使用前后端共享默认部署；本机 Connection 页面管理覆盖或显式禁用，重启生效；远程只读。 |
| Relay 连接与路由 | Relay 进程内存 | 重启断开远程连接；不作为业务数据或离线事件存储。 |
| 远程连接 profile 与设备私钥 | 浏览器本地安全存储 | session 按当前浏览器 profile 保存并受保护。 |
| Thread 的 UI 消费状态 | App Thread session | 来自 snapshot/change；是界面投影，不取代 Server/Codex 权威数据。 |

## 代码入口

- `packages/server/src/owner/server.ts`：Owner 服务启动和依赖组合。
- `packages/server/src/owner/app.ts` 与 `owner/runtime.ts`：Owner 应用服务和 WebSocket runtime 组合边界。
- `packages/server/src/codex/`：Codex App Server process、Conversation adapter 和内存事件缓冲。
- `packages/relay/src/main.ts`：Relay listener 与路由启动。
- `packages/app/src/app/entry/`：浏览器路由与启动入口。
- `packages/app/src/app/chat/session/`、`projection/` 和 `ui/`：Thread 状态、展示模型和 renderer。

各模块的状态所有权和拆分规则见 [Server 模块规则](../../packages/server/AGENTS.md)；本机和远程认证约束见 [Owner 远程架构](owner-remote.md)。
