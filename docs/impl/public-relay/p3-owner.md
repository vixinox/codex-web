# P3 Owner 身份与连接

## 状态、前置与目标

- 状态：**Verified（开发验证完成）**；依赖 P1，联调需要 P2。
- 先读[主规格](../public-relay.md)、根和 packages/server/AGENTS.md、docs/api/README.zh-CN.md、docs/testing.md。
- 目标：Owner 自动持有独立签名身份，无共享 secret 完成挑战接入，向本节点设备签发凭证，保持邀请、session 和撤销边界。
- 所有权：Server config、remote/trust-store、connector、remote/sessions、Owner device-management/application 适配、CLI、database-reset 相关边界测试。
- 排除：Codex App Server JSON-RPC、runtime 启动/认证、调度和对话业务变更；无需通过本工作包改动上游协议。

## 冻结接口和归属

遵守主规格 D01–D05、[协议](../public-relay.md#protocol)、[生命周期](../public-relay.md#lifecycle)、[邀请](../public-relay.md#invitation)。

- trust store 为 v2 签名/ECDH keyPair 与 peers 的唯一持久权威；使用 P1 生成/校验工具，版本字段和文件结构按主规格。
- Connector 持有每 socket connectionId、challenge、重连/心跳；RemoteClientSessions 持有设备握手、connectionId context、序列和撤销屏障。
- device-management 是 Web/IPC 设备生命周期的共同边界；应用组合模块只映射依赖，不塞签名/持久化实现。
- issue/active status 增加 nodeId，redeem 只返回唯一 `identity` 对象，不重复发送身份字段。CLI 使用 P1 fragment builder；P4 消费同一返回契约。

## 实施与清理

1. 新 trust 文件只接受 version 2。不存在才生成签名和 ECDH 两对密钥；验证公私对应、节点摘要和 peer 完整性后加载，原子写入。旧形状/损坏失败，移除 legacy peer ID/ownerCode 修补。
2. 删除 ServerConfig 的 remoteRelayOwnerToken、RELAY_OWNER_TOKEN 检查和 admission-token HMAC 文件；远程配置仍要求可信 HTTPS app origin，不扩大本机 admission。
3. open 后等待 challenge，验证版本/时限后签 owner-attach；生成每 socket UUID，所有 await 与 send 检查当前 socket 世代。ready 验证身份及 ID 后才标 connected。
4. 版本失败停止自动重连；普通断线保留有上限退避/抖动、心跳、客户端 teardown 和邀请失效。连接断开不能自动保留旧 invitation。
5. createPairedClientToken 使用本 Owner 签名身份和 30 天 claims。不存在中心 secret 或任意节点签发参数。
6. 设备握手/确认加入 connectionId 并采用 P1 context。保留持有设备密钥证明、设备撤销/授权复核、session device 绑定和 async fencing。对恢复 attach 标记 recovery-only transport；OwnerSessionRuntime 仅放行 Passkey options/verify，不建立可用业务 session，直到 Passkey verify 成功。
7. issue/status、redeem、CLI 类型/guard/输出同步，私钥与签名 secret 不进入 DTO。redeem wire 只返回 identity 一份权威身份；Passkey verify 成功时签发并返回新 clientToken。Owner issue 仍要求 Relay 在线，仍只有一份活跃邀请；无新设备管理入口。
8. 正常 db:reset 保留 v2 节点，只清 peers/控制面；旧 trust 先显式移除的切换步骤归 P5，不做自动删库或隐式迁移。Project 注册/凭据在 reset 中丢失的行为须如实说明。

## 验收与检查

优先扩展 trust-store.test.ts、connector.test.ts、device-management.test.ts、现有 session/runtime 与 database-reset 边界测试：

- 新目录初始化→重载身份不变；文件缺失与损坏/旧版明确不同；无效 keyPair、node 摘要、peer 重复失败且不覆盖文件。
- challenge 及签名接入、ID 每 socket 更新、错误 ready/版本拒绝、关闭/替换后迟到 send/verify 无效。
- 30 天设备 token 能被 P1/P2 验证，不能为其他 Owner 使用；过期 token 只能建立 recovery-only transport，未知/撤销设备被拒绝；Passkey verify 前业务请求拒绝，成功后返回新 token 并恢复 session。
- 同 session/context 可通信，跨 connectionId 密文失败；撤销中握手不能恢复权限。
- 邀请发放/替换/状态/取消/兑换及 CLI 全部输出身份绑定 fragment；兑换失败清理新 session/device，不撤销其他设备。
- 正常 reset 保留 v2 node identity、项目目录和 Codex Home；错误旧 trust 不被静默修补。实际既有数据不在测试中删除，使用临时 fixture。
- 日志与公开错误不包含密钥、邀请 reference 或客户端 bearer。

命令：先 `pnpm --filter @codex-web/server exec tsx --test src/remote/trust-store.test.ts src/remote/connector.test.ts src/owner/device-management.test.ts src/owner/cli.test.ts src/database-reset.test.ts src/owner/session-runtime.test.ts`；阶段完成运行 `pnpm test:server`、`pnpm typecheck`、`pnpm lint:architecture`、触及 TS 的 Oxfmt 检查。测试源码若因边界拆分更名，更新本包命令而非保留空路径。

## 完成与手工验收

允许局部选择纯辅助模块拆分和命名；不得压缩代码或加 lint disable 绕过 Server 450 行模块预算。记录接口与验证后交给 P4/P5。

实施后的用户验收由 P5 两套 Owner 场景统一执行；本任务不启动用户 runtime、不重置真实数据库、不替换线上 Owner。需要用户运行服务时报告 `pnpm server` 和独立 CODEX_DATA_ROOT 的配置要求。
