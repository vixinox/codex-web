# P1 身份与协议契约

## 状态、前置与目标

- 状态：**Verified（开发验证完成）**。先读[主规格](../public-relay.md)、根 AGENTS.md、docs/api/README.zh-CN.md 和 docs/testing.md。
- 依赖：无；P2/P3/P4 以本任务输出为唯一共享接口来源。
- 目标：实现公共 Relay v2 的类型、严格解析、独立签名与验证、邀请工具和连接会话 context。旧业务协议保持原有版本策略。
- 边界：Protocol 及其测试/exports；不接管 Owner 数据存储、Relay socket 状态或页面。无新密码学依赖，无新 package。

## 冻结输入与输出

遵守主规格 D01–D05 及[协议契约](../public-relay.md#protocol)、[邀请契约](../public-relay.md#invitation)。主规格规定的 Base64URL、raw key、签名元组、OwnerIdentity、client token、v2 frames、错误、session context 不得由消费者另行定义。

建议在现有 packages/protocol/src/relay/ 下按 identity/admission/invitation 职责分文件，由现有 relay export 暴露；文件名可局部调整，外部行为不可调整。共享接口最少提供：

| 接口职责 | 调用方及结果 |
| --- | --- |
| 签名身份生成、私钥导入/导出、节点摘要 | P3 持久化；公钥/密钥对严格验证 |
| OwnerIdentity 生成/验证 | P3 签；P2/P4 验；返回验证后的规范身份或失败 |
| Owner challenge proof 签名/验证 | P3 签、P2 验；输入 nonce/connectionId/identity |
| paired token 签名/验证 | P3 签、P2 验；正常 attach 和受限过期 token recovery attach 分别验证，注入 now |
| 邀请 URL build/parse | P3 CLI、P4 设置和登录；返回 reference/nodeId/next，拒绝 query 旧格式 |
| ECDH 公钥规范化、会话 context | P3/P4 保持完全相同编码；不得导出浏览器设备私钥 |
| v2 wire parser/guards | P2/P3/P4；严格 union，包含 challenge、ready identity 和握手 connectionId |

验证函数必须捕获导入/解码/验签错误并返回明确失败，不能将攻击输入变成未处理 Promise rejection。签名和验证为 async；接口不保存 socket、timer、注册表或全局秘密。固定编码和验证约束以主规格为准，避免两个实现各验各的字段。

## 工作与旧路径处置

1. 实现规范编码与签名工具，使用相同向量覆盖 Node 与 Web Crypto；无任意算法字段或公钥 JSON stringify 摘要。
2. 将 RELAY_PROTOCOL_VERSION 升为 2，更新 attach/ready/handshake union 和 parser。身份状态由对象表达，删除 ownerCode/ownerToken 字段，不保留 v1 union。
3. 提供版本预检查，供消费者在严格 parser 失败之前区分版本不匹配；其他非法帧保持安全失败。
4. 提供唯一邀请 builder/parser，拒绝重复 fragment、未知字段、query、外部 Relay/redirect 输入。
5. 统一会话 context，将 connectionId 纳入密钥派生；两端具体 socket 适配由 P3/P4 完成。
6. 改写现有 packages/protocol/src/relay/index.test.ts、crypto.test.ts 中被替换行为；不能保留只服务于旧 ownerCode 的测试。

## 验收与失败场景

- 规范 raw 公钥摘要稳定；等价但非规范 Base64URL、不合法 JWK、私钥当公钥、错误长度/点/算法、负数和非整数时间/epoch 全部拒绝。
- 身份任一字段篡改、其他节点签名、不同用途元组均失败；challenge proof 不能用于 paired token 或 identity signature。
- paired token 过期、超长 TTL、错误 device/node/epoch、额外段/字段失败；过期 token 仅可被识别为 recovery admission，不能作为正常 attach；设备持有证明由 Owner E2EE 握手验证。
- 邀请锚点和 ref 合法才返回；query 旧链接、重复字段、任意 next、无节点、node 长度错误失败。
- 包含 connectionId 的相同双方输入可解密；不同 ID 或序列/AAD 修改不能解密。
- v2 帧可以 round-trip；v1 不被 parser 接受。ready 不同时容纳两套相互矛盾的身份字段。

定向命令：`pnpm test:protocol`；然后 `pnpm typecheck`、`pnpm exec oxfmt --check <触及的 TS 文件>`。跨包尚未适配时显式记录临时 typecheck 失败归属，P5 前必须归零；不能把消费者错误认作 P1 契约测试成功的替代品。

## 集成与交接

在主规格记录实际暴露的接口名称和测试向量位置。P2/P3/P4 复用它们，不复制签名/URL 编码。实现者可自行选择纯辅助函数名称和模块拆分，不得调整冻结的 wire、算法、TTL、失败语义。

用户后验收：由 P5 统一进行，不为 P1 单独要求 UI 操作。任务完成须有定向验证结果，不包含公网部署或提交。
