# P2 Relay 接入与容量

## 状态、前置与目标

- 状态：**Verified（开发验证完成）**。依赖 P1；读取[主规格](../public-relay.md)、根 AGENTS.md 和 docs/testing.md。真实 Bun 1.4.4/Node attach 与 opaque forwarding smoke 已在 P5 运行；Caddy → 实际 Relay 来源链已在 P5 验证。
- 目标：任何 Owner 可免注册接入，但只能拥有自己的节点；所有 socket 从 upgrade 前到关闭都受公共试用资源约束。
- 所有权：packages/relay/src 的 main/app/router、接入控制器、配置/来源/资源辅助模块，以及 packages/telemetry 的 Relay 错误枚举。错误定义的改动只覆盖本协议需要，Owner 错误不得被顺带重构。
- 排除：Owner 持久化、浏览器 profile、账号/数据库、UI、实际 Caddy/VM 改动。

## 冻结契约与模块边界

先读主规格[协议](../public-relay.md#protocol)、[生命周期](../public-relay.md#lifecycle)、[资源](../public-relay.md#resources)。P1 是唯一密码学和 wire 实现。

- `main.ts` 负责严格加载环境和 Bun listener 参数；保留 127.0.0.1:8787，删除共享 secret。
- `app.ts`/接入控制器取得真实 requestIP、做 upgrade reservation、持有 challenge/timer/验证中世代和幂等 release。Hono 的 fetch 必须接收 Bun server 参数才能正确取得 requestIP，不能假设所有连接 peer 是浏览器。
- router 只处理验证后身份与路由的同步 commit，拥有 nodes、clients 和 reference。签名验证完成后再次同步检查在线节点和容量，不能以异步开始时的状态作为 commit 依据。
- 队列/统计读取真实 socket bufferedAmount。聚合额只维护单一权威归属，不能让 app/router 的计数各自漂移。禁止验证 Promise 无界串联。

## 实施内容

1. 严格解析对外暴露的 RELAY_* 数值、列表和关系；内部容量预算使用主规格列出的固定常量。未设置与空值不同。trusted proxies 默认空，当前 Caddy 的 loopback 信任由部署配置显式给出。
2. upgrade 前 reserve socket/source/pending；并发失败、upgrade 抛错都释放。open 发挑战，10 秒总窗口不因入站帧或验签重置。
3. 实现 pending→verifying→attached→closed。验证中的额外 attach/消息关闭；检查 nonce、identity、proof 后才登记/替换；socket close/error/timeout 使迟到结果无效。
4. 同节点 Owner 验证成功后替换并清旧客户端/邀请；旧 close 仅释放自己的状态。客户端重复 connectionId 拒绝。过期签名 token 仅以 reauth admission 入路由，Owner 握手后限制方法；A 节点不能指定 B 的连接发消息。
5. reference/nodeId 双重匹配，注册最长五分钟、每节点一个 reference；冲突不改变其他节点映射，过期/取消/Owner 丢失清理。
6. 实现来源解析、IPv4-mapped 规范化和 IPv6 /64 限额、source 表有界清理、连接/字节/消息 token bucket、封禁和发送前背压检查。算法和超限处分按主规格，不增加延迟转发队列。
7. Bun 同时限制 payload/backpressure、配置 ping/idle。按主规格处理 upgrade 状态码、安全 socket reason、日志采样和 60 秒聚合，health 不公开节点列表。
8. 删除 ownerCode 索引/resolve/冲突及 HMAC verifier，删除对应旧测试和安全日志字段；保留安全拒绝非法旧输入的测试。

## 验收与定向验证

以现有 app.test.ts、relay-router.test.ts 为基础拆分边界测试；来源/限流/生命周期用合成 request/socket 和可控单调时钟，不启动真实 VM：

- A/B 合法身份并存；伪造 nodeId、A 签 B、改公钥/epoch、跨节点 client token 和 forward 失败，不影响 B。
- replay nonce、跨 socket proof、验签后容量竞争、同节点并发替换、迟到 close/验签不复活或误删新状态。
- upgrade 失败/抛错、pending 超时、error/close 重复回调均释放一次；所有计数和 timer 最终回到零。
- 不可信 peer 的 XFF 不生效；可信链右向左解析，非法/重复/>16 hop 拒绝；IPv4/IPv6 source key 和封禁生效。
- 精确边界覆盖 source 表满/idle 清理、burst refill、普通/认证前帧上限、node/global queue 和字节预算；慢 A 不导致 B 被断开。
- 日志中没有签名 token、reference、密文、公私钥；重复拒绝采样和聚合不产生无界表。
- 来源容量错误对外不泄漏节点存在性；旧 protocol 得到版本失败，健康仍报告 v2 和 attached 数。

命令：`pnpm test:relay`、`pnpm test:protocol`、`pnpm typecheck`、`pnpm exec oxfmt --check <触及文件>`；若修改 telemetry，再跑 `pnpm test:telemetry`。真实 Node/Bun 互操作与 Caddy 来源链 smoke 归 P5，不用 router 单测冒充传输层验证。

## 完成与局部选择

完成后记录主规格默认配置实际落点、测试和已移除旧路径。可以选择辅助模块结构、计数器容器和内部接口名，不可改变配额语义、状态所有权、签名契约和公网错误策略。用户后验收由 P5 统一进行；本任务不修改生产 service/Caddy 配置。
