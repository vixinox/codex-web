# 文档导航

按目标选择阅读路径。现行行为以源码和对应的主题契约为准。指南说明操作步骤，架构文档说明系统职责，契约文档定义接口边界，前端文档说明浏览器消费路径。

## 指南

- [本地开发](guides/development.md)：安装依赖、启动 App 与 Owner、常用检查和 schema 更新。
- [远程访问](guides/remote-access.md)：配置 Owner、Relay 和前端构建。
- [测试规范](guides/testing.md)：测试分层、准入规则、速度和里程碑检查。

## 架构

- [系统架构](architecture/system.md)：组件全景、依赖方向、安全边界、Conversation 数据流和持久化所有权。
- [Owner 远程架构](architecture/owner-remote.md)：本机 admission、设备信任、enrollment 与 session 生命周期。

## 契约

- [Owner 认证与设备](contracts/owner-authentication.zh-CN.md)：本机和远程 admission、enrollment、session 与 Relay identity。
- [Owner Conversation 与事件](contracts/owner-conversation.zh-CN.md)：事件流、history、Conversation 命令和 Steer。
- [Owner 运维](contracts/owner-operations.zh-CN.md)：远程配置、设备管理、终端与本机 CLI。
- [Codex App Server](contracts/codex-app-server.md)：运行时边界、schema 更新和本机缓存流程。

## 前端

- [前端边界与数据流](frontend/README.zh-CN.md)：页面入口、connection profile、Conversation 消费和前端状态职责。
- [Transcript 架构](frontend/transcript-architecture.zh-CN.md)：会话状态、展示投影和聊天 renderer 的实现路径。
- [Theme generation](frontend/theme-generation.md)：主题色表的生成与检查。

模块局部维护规则见 [Server 模块规则](../packages/server/AGENTS.md) 和 [Chat UI 规则](../packages/app/src/app/chat/AGENTS.md)。
