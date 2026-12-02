# 公共 Relay 接入开发规格

## 状态与启动指令

- 状态：**Verified（开发验证完成）**。P1–P5 已完成；协议、Relay、Owner、浏览器检查、真实 Node/Bun/Caddy 互操作与隔离浏览器回归通过。正式公网两机用户后验收单列，不等同于本地开发验证。
- 当前交付范围：更新目标规格后实施 P1–P5。不得把任务状态或单测通过报告为完整公网产品验收通过。
- 不创建提交。公网部署、停止用户服务和实际删除现有数据不由本规格自动授权；P5 提供切换说明并完成开发期本地验证。
- 实施中先更新受影响的规格再调整已冻结的契约；通过开发期检查后才将功能标记为 Verified。实施后用户验收单独记录。

## 目标与用户模型

任何人都能在自己的机器运行一个 Owner，配置公开的 `wss://relay.vixinox.com/ws`，通过同一前端访问自己的 Owner，无需平台注册、申请资格或取得平台共享密钥。每个 Owner 实例仍只有一个 Owner 身份，各自持有项目、凭据、设备、session 和 Codex runtime。公共 Relay 不运行用户任务，不存储业务正文，不拥有业务授权权力。

```mermaid
flowchart LR
  A[Owner A] <-->|出站 WSS| R[公共 Relay]
  B[Owner B] <-->|出站 WSS| R
  R <-->|A 的 E2EE 通道| BA[浏览器 A profile]
  R <-->|B 的 E2EE 通道| BB[浏览器 B profile]
  P[同一个静态前端] --> BA
  P --> BB
```

一个浏览器可以分别保存 A、B 的连接；添加 B 不复用 A 的设备私钥或覆盖 A 的 profile。公共试用采用单实例、尽力服务和明确资源上限，不承诺容量或可用性 SLA。

## 基线、事实与冲突

以当前工作区源码行为为实施基线。用户说明工作区干净；未检查 Git 历史、暂存或未暂存差异，也未把差异意图作为设计依据。以下是已验证的基线，不是目标行为：

| 事实 | 入口与证据 | 目标处置 |
| --- | --- | --- |
| Relay 已按 nodeId 保存多个节点和各自 clients | [relay-router.ts](../../packages/relay/src/relay-router.ts) 及同目录测试 | 复用路由，替换所有权验证 |
| Owner 和 paired client 均使用全局 HMAC secret | [connector.ts](../../packages/server/src/remote/connector.ts)、`remote/admission-token.ts`（已删除）、Relay verifier | 全部删除，不公开 secret |
| 协议为 v1，Owner attach 带 ownerCode/ownerToken | [Relay protocol](../../packages/protocol/src/relay/index.ts) | v2 独立公钥身份 |
| trust store 保存随机 nodeId、ECDH keyPair、peers，并修补部分旧格式 | [trust-store.ts](../../packages/server/src/remote/trust-store.ts) | 新严格格式，不迁移旧身份 |
| 邀请为五分钟、单次 reference，兑换由 Owner 串行处理 | [device-management.ts](../../packages/server/src/owner/device-management.ts)、[invitation store](../../packages/server/src/remote/enrollment-invitation-store.ts) | 保留生命周期，增加链接身份锚点 |
| 邀请优先复用相同 Relay 下最近使用的 profile | [device-key-store.ts](../../packages/app/src/lib/remote/device-key-store.ts) 及测试 | 按 Relay 和目标节点选择 |
| CLI、设置页和 lib 存在分别构造 query 邀请 URL 的代码 | [cli.ts](../../packages/server/src/owner/cli.ts)、App connection-screen 和 relay-profile | 一个共享 fragment 契约 |
| 总连接计数主要覆盖成功 attach 的 session | Relay app/router | upgrade 前准入，覆盖 pending/verifying |
| db:reset 通过 clearPeers 保留节点身份，再删除 SQLite | [database-reset.ts](../../packages/server/src/database-reset.ts) | 正常 v2 reset 仍保留身份；旧版切换先显式移除旧 trust 文件 |

实施前的 [远程架构](../owner-remote-architecture.md)、[API](../api/README.zh-CN.md)、[前端规范](../frontend/README.zh-CN.md) 和 [远程部署](../remote-access.md) 描述单节点/共享 secret 基线。本工作包取代它们对目标行为的限制；P5 已同步这些主题文档到当前实现。主规格状态以实际开发检查为准；Bun 跨运行时 smoke 已通过，公网用户后验收仍单列待进行。

## 决策与不变量

| ID | 状态 | 决策与边界 |
| --- | --- | --- |
| D01 | Confirmed | 免注册独立公钥接入，无账户、中央注册库或共享接入 secret |
| D02 | Confirmed | 新增 ECDSA P-256/SHA-256 签名身份，与 ECDH 分开，无新密码学依赖 |
| D03 | Confirmed | 邀请 fragment 带节点身份锚点；UI 不显示公钥或要求核对指纹 |
| D04 | Confirmed | 当前无用户，干净替换；可显式重置开发数据库，无双协议及历史格式迁移 |
| D05 | Confirmed | 每实例仍是单 Owner；本机 loopback/Host/Origin admission 和远程设备/session 边界保留 |
| D06 | Confirmed | 首版单实例公共试用，含资源限制、基础封禁和安全日志，无高可用/计费 |
| D07 | Recommended default（已采用） | 下述 wire 字段、编码、状态及配置默认值是交接用实现决策；不是用户逐字段指定。改变它们须先修订本规格 |
| D08 | Confirmed | 按 P1–P5 实施；不提交、不自动公网部署、不停止用户服务或删除真实数据 |

安全不变量：A 的签名能力不能取得 B 的节点、客户端路由或业务权限；未经验证不能替换节点；Relay 只见路由元数据和密文；客户端凭证通过不等于设备持有证明或 Owner session 通过；失败只清理自己的候选连接/profile；任何 async 验证不得复活已关闭或已替换状态。公钥身份只能证明节点归属，不能防止同一个人创建大量身份，资源控制必须独立存在。

<a id="protocol"></a>

## 身份、编码与协议契约

### 通用编码与密码学

- `RELAY_PROTOCOL_VERSION = 2`。只升级 Relay attach/handshake/encrypted 契约；Owner 业务 envelope 不新增版本。
- 所有二进制均为无 padding 的规范 Base64URL：decode 后重新 encode 必须一致。节点摘要 32 字节、公钥 raw 65 字节且首字节 0x04、签名 IEEE-P1363 `r || s` 64 字节、挑战 32 字节。
- 签名算法只允许 ECDSA P-256/SHA-256。签名输入为下述固定元组的 `UTF8(JSON.stringify(tuple))`，不能对任意对象 stringify 后当规范化编码，也不允许算法协商。
- 所有时间为毫秒 Unix timestamp，所有时间、epoch、序列为非负有限 safe integer。过期条件为 `now >= expiresAt`，不提供额外时钟宽限。
- nodeId 为 `base64url(SHA256(UTF8("codex-web-relay/v2/node-id\u0000") || rawSigningPublicKey))`，固定 43 字符，不接受自定义 nodeId。
- ECDH 公钥统一序列化为 `JSON.stringify({ kty: "EC", crv: "P-256", x, y })`；x/y 为规范 32 字节 Base64URL，禁止 d，拒绝无效曲线点。浏览器与 Owner 均使用共享契约的该表示。
- 密钥导入、长度、类型、范围和未知字段校验是运行时边界；不依靠 TypeScript 类型替代。密钥对加载时验证公私钥对应关系。

```ts
type OwnerIdentity = {
  nodeId: string
  signingPublicKey: string // raw P-256 public key, base64url
  ownerPublicKey: string   // canonical ECDH public JWK JSON
  trustEpoch: number
  signature: string
}

type PairedClientClaims = {
  nodeId: string
  deviceId: string
  trustEpoch: number
  expiresAt: number
}
```

身份签名元组：`["codex-web-relay", 2, "owner-identity", nodeId, signingPublicKey, ownerPublicKey, trustEpoch]`。记不含签名的后四个身份值为 `identityFields = [nodeId, signingPublicKey, ownerPublicKey, trustEpoch]`。

Owner 接入签名元组：`["codex-web-relay", 2, "owner-attach", nonce, connectionId, ...identityFields]`。必须同时验证 identity.signature 与 proof，不能以其中之一替代另一个。

paired client token 固定为 `base64url(UTF8(JSON.stringify(claimTuple))) + "." + base64url(signature)`，其中 `claimTuple = ["codex-web-relay", 2, "paired-client", nodeId, deviceId, trustEpoch, expiresAt]`；signature 签 claimTuple 的 JSON UTF-8。正常 attach 的 TTL 为 30 天；Relay 拒绝过期及剩余有效期超过 30 天的正常 attach。该 token 是可在多次连接使用的 bearer；它本身不提供设备私钥持有证明，也不承诺一次性防重放。过期 token 可用于受限的 Passkey recovery attach：Relay 只验证签名和身份绑定，Owner 必须先用 E2EE 握手证明已登记设备私钥，再将该连接限制为 Passkey options/verify；认证成功后 Owner 重新签发 30 天 token，客户端持久化替换旧 token。恢复 attach 不授予业务方法，不延长旧 token；被撤销设备仍由 Owner 拒绝。

身份/签名/invitation/session-context 工具归 Protocol，共享同一实现与测试向量；App 的非导出设备私钥继续使用 Web Crypto，不能为复用工具而导出它。

### Wire 变化

保留 `relay.attach`、`relay.ready`、`relay.forward`、enrollment register/unregister、client connected/disconnected 和 E2EE frame 名称。严格拒绝不在对应 union 内的字段。新增/替换如下：

| 消息 | v2 必需字段（除 type/version） |
| --- | --- |
| `relay.challenge`，服务端在 socket open 后发送一次 | `nonce`, `expiresAt` |
| Owner `relay.attach` | `role: "owner"`, `connectionId`, `identity: OwnerIdentity`, `proof` |
| paired client `relay.attach` | `role: "client"`, `connectionId`, `nodeId`, `deviceId`, `trustEpoch`, `clientToken` |
| paired recovery `relay.attach` | 正常 paired 字段加 `admission: "reauth"`；只允许有效签名但已过期的 client token |
| enrollment client `relay.attach` | `role: "client"`, `admission: "enrollment"`, `connectionId`, `nodeId`, `reference` |
| `relay.ready`，Owner/client 都返回 | `role`, `connectionId`, `nodeId`, `identity: OwnerIdentity` |

ready 不再并列返回可与 identity 冲突的公钥/epoch 字段。现有 client connected/disconnected 字段继续用于 Owner 路由；其中 ECDH 公钥必须来自节点的已验证 identity。enrollment attach 的 nodeId 必须等于 reference 映射的节点；不得只凭浏览器自报节点路由。

Owner 和浏览器每次新 socket 都生成新的 UUID connectionId。ready 的 role、nodeId 和 connectionId 必须匹配本次请求。客户端收到 challenge 要验证 v2；paired/enrollment attach 不需要签 Relay challenge，不能因此跳过 ready 身份校验。

`handshake`、`handshake.ok` 增加 `connectionId`，两端核对它与自己的路由槽一致。会话派生 context 为固定元组 `JSON.stringify(["codex-web-relay", 2, "session", nodeId, trustEpoch, ownerPublicKey, clientPublicKey, connectionId])`，沿用 ECDH + HKDF + AES-GCM 和序列校验。Owner 与浏览器不能信任 Relay 改写本端生成的 ID。连接间 ID 不同导致密钥上下文不同。

### 错误与版本失败

- 首个挑战、入站 envelope 的版本检查先于 v2 细分 parser；不匹配关闭 `1002/protocol_version_mismatch`。Owner 与 App 显示需要协调升级并停止自动重连；显式新操作或新版本启动可重试，不提供 v1 fallback。
- 认证错误统一 `1008/attach_rejected`；reference 错误 `1008/invalid_enrollment_reference`；认证超时 `1008/attach_timeout`。不得泄漏失败签名、声明或其他节点是否存在。
- upgrade 前来源封禁/无法可信确定来源返回 403，来源速率返回 429，容量/来源表耗尽返回 503，无详细拓扑。socket 内容量/速率失败关闭 `1013/relay_busy`；帧过大为 1009。
- 保留同节点 `4002/replaced`、`peer_disconnected`、`slow_consumer` 等生命周期原因；删除 owner_code_conflict。对普通网络故障保留现有有上限退避与抖动，不把断网推断为设备撤销。

<a id="lifecycle"></a>

## 状态归属、持久化与生命周期

### Owner 数据

`CODEX_DATA_ROOT/remote-trust.json` 为单一权威文件，新格式固定为：

```ts
type PublicRelayTrustState = {
  version: 2
  nodeId: string
  trustEpoch: number
  keyPair: { publicKey: string; privateKey: string } // ECDH canonical public / private JWK JSON
  signingKeyPair: { publicKey: string; privateKey: string } // raw public / private JWK JSON
  peers: { id: string; publicKey: string; createdAt: string; lastSeenAt: string | null }[]
}
```

首次新数据根目录生成两对密钥、epoch 0 和空 peers。导出的私钥只写本机受限文件；不通过业务 DTO、URL 或日志输出。持久化沿用单写入链、同目录临时文件与 rename；文件权限 0600，Windows 继续使用平台权限语义。只有文件不存在才生成，缺失字段、v1/无版本格式、重复设备键/ID、损坏或密钥不一致均失败关闭。移除旧 peer ID/ownerCode 自动修补。

`OwnerConnector` 拥有 socket、每 socket connectionId、challenge 处理、重连和心跳；`RemoteClientSessions` 拥有设备握手、密钥、序列、撤销屏障和 Owner runtime。正常 `pnpm db:reset` 仍仅重置控制面数据和 peers、保留有效 v2 节点身份，不能悄悄变成身份轮换。本工作包不增加密钥恢复、自动轮换或节点改名接口；丢失身份只能建立新节点并重新邀请。

### Relay 接入状态

```text
upgrade reservation -> pending -> verifying -> attached -> closed
                                \-> closed
                  \-> closed
```

upgrade 前预留 total/source/pending 名额，失败或抛错回收。open 后启动认证期限并发送 challenge。每个 socket 仅接受一次 attach；同步切到 verifying 后再 await 签名验证，额外 attach/认证中消息关闭，避免无限 Promise 链。全局 pending 数包括验证中的 socket。所有 await 完成后重新验证 socket 世代、未关闭状态和 deadline，再在一次同步 commit 中重新检查节点/全局容量并登记。未 commit 不能移除旧连接。

名额、timer、挑战和 socket 状态归 Relay 接入控制器；router 拥有验证后的 nodes/sessions/reference 路由。二者以一次性 reservation ID 关联，统一幂等 release，不能各自维护不一致的总连接计数。关闭、error、验证拒绝、超时、upgrade 失败均走同一释放路径。

同 nodeId 且身份匹配的合法 Owner 可替换旧 Owner；验证后才清理该节点旧客户端和邀请，要求重新握手。旧 socket 的迟到 close 不得删除新节点或新客户端。达到总 socket 上限时不为未经认证的“替换请求”绕过准入，旧连接释放后才能重试。

客户端进入 router 前校验节点在线、设备 token 的签名与绑定，或 reference/nodeId 对应关系；同节点重复 client connectionId 拒绝，不驱逐已有客户端。每节点最多一个 active reference，register 的 expiresAt 必须在未来且不超过五分钟；过期及时清理，跨节点 reference 冲突拒绝且不修改原映射。Owner 断开/替换、取消或撤销清理 reference；Relay 重启不保留路由或邀请。

撤销仍以 Owner 设备授权为最终边界。尚未过期的旧 client bearer 可能到达 Relay，Owner 必须拒绝已撤销设备并终止连接；不新增 Relay 设备授权数据库，也不宣称 bearer 已在 Relay 全局立即失效。

<a id="invitation"></a>

## 邀请与多 Owner 浏览器契约

```text
https://codex.vixinox.com/app/enroll#v=2&ref=<reference>&node=<nodeId>
https://codex.vixinox.com/app/enroll#v=2&ref=<reference>&node=<nodeId>&next=connection
```

共享 builder/parser 放 Protocol 并由现有 relay export 暴露，无新 package。仅接受该路径和空 query；fragment 只允许 v/ref/node/next，每字段只能出现一次。v 必须为 2，reference 为当前 18 字节随机值的规范 Base64URL，node 为规范节点摘要，next 只能是 connection。拒绝旧 query ref、缺少锚点、重复或未知字段、任意跳转、Relay URL、长期 token 与私钥字段。生产 appOrigin 仍为可信配置的 HTTPS origin。fragment 不发送给 HTTP 服务器，但仍是用户应保密的一次性链接，不宣称可公开分享。

Owner 的 issue、active status、CLI IPC issue 返回 `{ reference, nodeId, expiresAt, appOrigin }`；status 无邀请仍为 `{ active: false }`，有邀请保留 `active: true`。redeem 返回 `{ ownerId, deviceId, clientToken, sessionToken, expiresAt, identity: OwnerIdentity }`；身份唯一来自 identity，消费者不再重复接收 nodeId/ownerPublicKey/trustEpoch。UI DTO 不展示 identity，身份字段只进入认证流程和安全存储。Passkey verify 在 recovery attach 上另返回新 `clientToken`；只在认证成功且该设备仍被授权时签发。

浏览器顺序：

1. 解析链接锚点，查找 `(规范 relayUrl, nodeId)` 的 paired profile；存在多个同节点记录时选 lastConnectedAt/createdAt 最新者，其他记录不自动合并或删除。
2. 对已有 profile 保留 pin、设备私钥和 session，未知节点新建独立 draft。兑换去重键为 `[relayUrl, nodeId, reference]`，不能只按 reference 或 Relay 去重。
3. 验证 ready 的 connectionId、身份签名、公钥摘要和邀请锚点，再与已存 signingPublicKey/ownerPublicKey/trustEpoch 核对。任何 mismatch 都失败，不降级创建替代 draft，也不先使用旧设备私钥与错误目标协商。
4. E2EE handshake、Owner redeem 和 session 绑定成功后核对 ownerId/返回 identity，才写入完整 profile。签名公钥存入 profile；session 加密的 AAD 同时绑定 signingPublicKey 及现有 identity 字段。
5. 已知节点复用设备；新节点私钥独立。失败不覆盖旧 profile/session，只移除本次创建的 draft。消息排空、旧 socket fencing、可信 device_revoked 与普通断网区别继续保留。

IndexedDB `codex-web-remote` 升到版本 4，升级事务清空重建 connection-profiles 并删除旧 device-key store；不转换 v1 profile 或凭证，不读取旧格式作为恢复路径。新记录严格要求身份字段。部署说明明确所有旧远程连接需重新邀请；同域名下多个 Owner 的数据隔离覆盖自动化测试。本机 localhost 继续本机 admission，不消费远程邀请。

<a id="resources"></a>

## 公共试用资源配置与运营

这些默认值是首版保护策略，不是压测结果。运营配置只暴露总连接、来源连接/速率、帧上限、可信代理及封禁列表；pending、节点/客户端、附着速率、队列和字节预算使用固定内部常量，后续按运行数据调整。数值字段必须为正 safe integer（端口为 1–65535），空字符串和无效值启动失败。现有 RELAY_HOST/PORT 保留 loopback/8787 默认。所有 byte 单位为字节，MiB 为 1048576。列表为空表示无条目，逗号分隔并 trim；非法 IP/CIDR/nodeId 启动失败。

| 环境变量 | 默认值与语义 |
| --- | --- |
| RELAY_MAX_CONNECTIONS | 256，含预留/pending/verifying/attached 的全部 socket |
| RELAY_MAX_CONNECTIONS_PER_SOURCE | 32 |
| RELAY_CONNECTIONS_PER_MINUTE / RELAY_CONNECTION_BURST | 30 / 10 |
| RELAY_MAX_FRAME_BYTES | 2097152，Bun 和应用层同时限制 |
| RELAY_TRUSTED_PROXIES | 空列表；当前 Caddy 部署显式设置 127.0.0.1/32,::1/128 |
| RELAY_BLOCKED_NODES / RELAY_BLOCKED_SOURCES | 空列表，节点摘要列表 / IP 或 CIDR 列表 |

内部首版常量：attach 超时 10 秒、最大 attach 8192 bytes、pending 总量 32、每来源 pending 4、节点 32、每节点 client 8、连接/node/global queue 4/8/32 MiB、节点消息 250/s burst 500、节点字节 1/4 MiB/s、全局字节 8/16 MiB/s、来源表 4096 项/闲置 5 分钟。启动时验证 frame 与 queue/burst 关系；来源表满时拒绝新来源，不驱逐有连接的来源。

来源识别归接入控制器：从 Bun/Hono 的真实 requestIP 开始，只在直连 peer 属于 trusted proxies 时从 X-Forwarded-For 右向左剥离可信代理，选首个非可信地址。trusted peer 缺少有效来源或含无法解析的地址则拒绝；非 trusted peer 忽略该 header。忽略 Forwarded/X-Real-IP，拒绝超过 16 hop 或含非法地址的链。Fetch Headers 会合并重复 header，应用不能可靠区分合法链与合并后的重复行；可信边缘代理必须覆盖调用者自报 XFF，不能声称应用层已检测原始重复行。IPv4-mapped IPv6 先规范化；封禁对原始规范来源执行，限额 key 则 IPv4 单地址、IPv6 /64。trusted proxies 范围仅为真实代理，不默认信任整个私网。当前为 DNS-only + loopback Caddy；切到其他代理链需显式修改配置并重新验证。

限流采用单调时钟 token bucket，初始 bucket 为对应 burst。来源连接速率按每次 /ws upgrade 尝试计费，包括失败尝试；所有已建连接计入来源上限。source 表满先清理无活动连接且闲置达到 idle 时间的条目，无空位则拒绝新来源，不驱逐仍有连接的条目。表项 timer/统计有界，测试使用可控时钟。

消息数按节点汇总 owner 和各 client 入站帧；转发字节按编码后 UTF-8 frame 计，每次被接受的单向转发计一次 node 和 global budget，不重复按两端计。控制帧计消息预算，体积受帧限制。发送前读取 socket 实际 bufferedAmount，聚合到 node/global，加入本帧后不得超过 queue cap；不能用 Promise 队列代替容量检查。Bun 同时设置 maxPayloadLength、每连接 backpressureLimit 并在超限时关闭。空闲连接由 Bun WebSocket ping/idle 管理，设置 idleTimeout 60 秒、sendPings true。

超额不排无限队列：client 入站速率违规关闭该 client；Owner 自身入站违规关闭所属节点。global/node 字节预算耗尽拒绝本帧并关闭对应 client（Owner forward 时关闭被寻址的 client）；慢消费者同样只清理对应 client。控制或 Owner socket 自身无法安全发送时才终止该 Owner 节点，不关闭其他节点。

封禁在启动时加载，修改配置后重启生效，无后台账户和封禁 API。增加按原因聚合的准入/认证/转发/背压计数，每 60 秒输出在线节点、attached/pending/total、转发字节和积压汇总。重复拒绝详情每原因每秒最多一条，抑制数量并入汇总；不记录来源地址列表、签名凭证、reference、密文正文或私钥。健康响应保留 status/protocolVersion/connections（attached 数），不新增节点/设备/来源明细。运营者可从 systemd/Caddy 日志观察，不建设监控面板。

<a id="replacement"></a>

## 替换、切换与非目标

干净替换，无迁移兼容：删除 RELAY_OWNER_TOKEN 和 remoteRelayOwnerToken 配置、HMAC admission 文件/调用/校验、ownerCode 生成/索引/冲突分支、旧 trust 修补、旧 query 邀请和旧 profile 接受逻辑。对应测试改写为新不变量或删除，不能为退役行为新增兼容测试。安全拒绝旧格式/版本的测试保留。各模块在替换时清理，P5 只核对遗漏。

正式文档更新归 P5：root README/.env.example、docs/remote-access、owner-remote-architecture、api、frontend 及必要的根/模块指引；docs/architecture 只调整公共 Relay 的系统图和真实职责描述，不建立第二份根架构总结，不记录实施流水。

切换运行手册必须包含：

1. 先完成 P1–P4 开发检查，准备一致版本的 Relay、Owner 和前端；安排一次切换，保留现有 Caddy 其他站点。
2. 操作者停止对应 Owner，核对解析后的 CODEX_DATA_ROOT 和 Codex Home/项目目录是不同目标。不进行全数据根目录递归删除。
3. 明确删除清单仅为该 Owner 的 remote-trust.json 及其 .tmp、owner.sqlite/-wal/-shm；实际命令必须先验证绝对路径。现有 db:reset 会加载旧 trust，故必须先显式移除旧 trust，再用新版 `pnpm db:reset` 重建控制面。不得自动忽略旧 trust 继续运行。
4. 明确数据库重置会丢失控制面 Project 注册、凭据库、设备、Passkey、session 和事件；项目文件与 Codex Home transcript 保留，不承诺已删除凭据库可恢复，不删除 .credential-encryption-key 或 runtime 目录。
5. Relay 环境文件移除旧 secret，显式配置可信 loopback 代理和本表限额；保持 loopback listener、Caddy 443 代理和自动 HTTPS。新前端绑定同一可信 HTTPS app origin，bundle 仅配置公开 Relay URL。
6. 启动/切换一致版本；浏览器升级存储后重新邀请；核对健康和 v2 WSS。旧版本不保留备用双入口，也不使用 Git 回滚作为方案。

手册是交付物，不是本轮或新对话对线上 VM/用户数据操作的自动授权。非目标：Guest、租约/配额持久化、匿名远程 workspace、Relay 账号、计费、中央业务存储、多实例调度、高可用、任意自定义 Relay UI、Codex 上游协议改动。

<a id="packages"></a>

## 任务包与里程碑

| 任务 | 状态 | 依赖 | 主要结果 |
| --- | --- | --- | --- |
| [P1 身份与协议](public-relay/p1-protocol.md) | Verified | 无 | 共享编码、签名、wire、邀请与会话上下文 |
| [P2 Relay 接入与容量](public-relay/p2-relay.md) | Verified | P1 | 节点所有权、准入/关闭、来源和资源控制 |
| [P3 Owner 身份与连接](public-relay/p3-owner.md) | Verified | P1 | 严格身份存储、挑战证明、独立签发和 CLI |
| [P4 浏览器多 Owner 连接](public-relay/p4-browser.md) | Verified | P1；集成需 P2/P3 | 身份锚点、profile 隔离、fragment 登录/设置 |
| [P5 集成与切换](public-relay/p5-integration.md) | Verified | P2/P3/P4 | 跨模块检查、实际 Bun/Caddy/浏览器验证、主题文档和切换手册 |

P1 主导公共接口，P2/P3/P4 不各自发明 wire；跨任务接口变化先改主规格/P1。用户已明确授权并行代理；任务拆分本身不授权提交。先保证 P1 自身契约测试通过，再推进消费者；P2/P3 可按依赖顺序独立开发，最终由 P5 集成。

<a id="validation"></a>

## 验收、开发验证与用户验收

开发期必须覆盖以下不变量，主要测试归属写在任务包，其他层只测自己的适配，避免重复巨型 fixture：

- A/B 独立 Owner 无 secret 同时连接，不能跨节点冒充、替换、签发/使用凭证或转发。
- 身份摘要、签名、公钥、用途、角色、epoch、设备、有效期任一不匹配都拒绝；Node/Bun/浏览器实现共享相同签名与编码向量。
- 挑战过期、跨 socket 重放、验证中关闭/超时/替换和迟到结果不注册节点或泄漏名额。
- 新 connectionId 绑定 context，旧连接密文不能在新连接通过；成功握手仍能恢复合法 Owner session。
- A→B 新增 profile、A 重登复用、identity mismatch、邀请失败保留旧 session；新 draft 清理且私钥不串用。
- 邀请单次、取消、替换、过期、重启、撤销和并发兑换；设备撤销失败关闭、跨存储失败不假装原子成功。
- upgrade 失败、准入计数、伪造转发头、IPv4/IPv6、来源表满、时间边界、限流/积压、日志采样与幂等 cleanup。
- v2 identity 持久化、损坏/旧格式拒绝；显式 reset 保留 v2 身份和项目/Codex Home；禁止凭据和 payload 泄漏。

实现者按任务先跑定向测试，阶段与最终检查遵循 [测试规范](../testing.md)：

```text
pnpm test:protocol
pnpm test:relay
pnpm test:server
pnpm test:frontend
pnpm typecheck
pnpm exec oxfmt --check <实际触及的 .ts/.tsx 文件>
pnpm lint:architecture
pnpm quality:check
```

最终必须有全量 `pnpm test` 成功结果；成功的 quality:check 已包含全量 test/typecheck/lint 时引用其结果，不无理由重复。环境基线不匹配如实报告“未建立耗时验收”，不自动校准；代码检查失败不能归为用户验收。未授权提交时不自行 stage；获授权提交前按根指引运行 lint:staged。

新增自动化以纯协议、边界、可控时钟、合成 socket 和必要临时持久化 fixture 为主；实际可运行的 Node/Bun 互操作验证计入 P5，不建立空 integration 命令。禁止新增 DOM/Playwright/截图测试；触及 renderer/页面按规范手工浏览器回归。浏览器环境能力也需要真实手工确认，不能仅以 Node crypto 成功替代。

实施后用户验收（非开发阻塞）：用户运行两个独立数据根的 Owner、同一个 HTTPS 前端和公网 Relay，分别邀请、收发、切换、撤销和断线恢复；停止 A 不影响 B。确认页面不暴露身份字段，过期/版本错误提示可理解。需要运行服务时报告相应 pnpm 命令并复用已有服务，不擅自接管用户进程或线上 VM。

## 实施记录与验证范围

- 已采纳架构审阅建议：复用现有 Relay 节点路由、Owner 授权与浏览器 profile，不新增账号/注册控制面或协议兼容层；redeem 使用唯一 identity DTO，首版容量多数为内部常量；补齐 30 天 paired token 过期后的 Passkey-only recovery。
- P1/P3/P4 共享同一规范编码和签名工具；严格 trust v2、fragment invitation、IndexedDB v4 与 session AAD 已落地。Owner 连接世代、恢复门禁、Relay 异步准入、替换清理和真实背压均有定向覆盖。
- 最终全量 `pnpm quality:check` 成功：lint、typecheck、pnpm test 全部退出 0，当前环境耗时基线通过；Protocol 34、Relay 20、Server 223、App 310、工具 21 项测试通过。`pnpm lint:architecture` 与触及 TS/TSX Oxfmt 检查通过。随后新增 smoke 脚本也通过 lint、Server typecheck、Oxfmt 与实际执行。
- 实际环境：Node 24.19.0、Bun 1.4.4、Caddy 2.11.9、Chrome。可重复 wire smoke 通过两个 Owner attach、配对客户端、不透明转发、跨节点路由拒绝、伪造 proof 拒绝、v1 1002 拒绝和 A 下线不影响 B。
- 实际来源链验证：Caddy 仅绑定 loopback 8788 → Bun Relay 8787；直连自报封禁地址 XFF 返回 403，同样请求经 Caddy 收到 v2 challenge，确认边缘覆盖伪造头且 Relay requestIP 适配生效。另有纯来源链/IPv6/限流测试；未声称验证公网 TLS、生产代理配置或负载极限。
- 手工 Chrome 使用临时双 trust root 和真实 OwnerConnector，经直连及 Caddy 分别完成 A/B enrollment、不同 profile、A 再次邀请复用原 profile、重复邀请失败后保留已有 session、设置二维码生成/取消、B 在 A 停止后恢复 session 并读取设备设置。登录列表可见独立条目。修复手工回归暴露的 hook 重试循环：由 runtime controller 统一持有有上限退避，耗尽后保持失败；正常故障不删除 profile。剪贴板 API 的复制按钮已操作，但自动化读取剪贴板返回空，不据此宣称 OS 剪贴板内容验收通过；URL builder/parser 由共享契约测试覆盖。
- 测试用 Vite 为隔离 loopback 5174，因现有 5173/3000 为用户运行实例；没有改变本机授权的精确 5173 边界。测试 Owner 不启动 Codex 子进程，业务正文/公网两机收发和系统 Passkey 对话框属于后续真实环境验收；协议恢复门禁、session 和 token 更新有自动化覆盖。
- 可执行测试入口与具体命令见 [P5](public-relay/p5-integration.md#smoke)。临时数据仅由 fixture 创建并清理；未执行生产部署、用户服务替换、真实数据删除、stage 或提交。

用户后验收仍需在正式 HTTPS/WSS 与两台 Owner 机器上按上节执行；Safari、真实 Passkey 硬件/同步凭据和生产容量没有在本机验证。
