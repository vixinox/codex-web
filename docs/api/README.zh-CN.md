# API 边界

本文定义 Owner WebSocket 与 Relay 相关的应用契约。本机与远程访问边界见[Owner 远程架构](../owner-remote-architecture.md)；这里不复述实现计划或历史验收状态。

## Owner WebSocket

Owner 控制使用经过认证的 Owner WebSocket protocol。所有 workspace、Project、Thread、Turn、事件和 Owner 管理方法都在 Owner Gateway 内执行，并按各领域接口返回浏览器；已认证 Owner 的业务内容不经过保密性投影。

远程 admission 有 enrollment、paired session 和受限 Passkey recovery 三个流程；Owner 本机/CLI 是受限的本地管理入口，不是远程登录凭据：

1. **一次性链接登录（enrollment）**：消费短期、单次 invitation，验证浏览器设备公钥；首次登记设备，已登记公钥复用 deviceId，为本次登录创建 session。无需配置 Passkey。
2. **已知设备 Passkey 重新认证**：有效的 paired Relay token 建立正常连接；Owner session 失效时，profile 可执行 Passkey challenge/verify 并获得 Owner session。
3. **过期 paired token recovery**：30 天 token 过期后，仍持有已登记设备私钥的 profile 可用签名凭据发起 `reauth` attach。Owner E2EE 握手核验设备持有证明及当前设备授权后，只开放 Passkey options/verify；Passkey 成功才返回新 30 天 `clientToken` 并建立 Owner session。业务方法、session 恢复及设备管理在此之前均拒绝。被撤销设备不能通过 Passkey 恢复；没有设备私钥则需新的 enrollment invitation。

在所有远程设备丢失时，Owner 本机或 CLI 生成新的 enrollment invitation；不提供远程 recovery code admission。

已配对设备使用设备 token 和 session token 恢复，不需要再次经过 enrollment。所有已认证方法必须绑定 Owner、device、trust epoch 和当前 session。Relay paired token 仅用于节点路由 admission，不替代 Owner session 或设备授权。

## 设备邀请契约

设备邀请由 Owner 本机、CLI 或已认证的已配对设备生成。它必须具备以下行为：

- 随机、短时、单次消费、可取消；
- 消费时绑定经过 E2EE 持有证明的浏览器设备公钥，不接受自报 deviceId；
- 成功消费后登记或复用 remote device 并签发 session；失败清理本次授权，不撤销已有设备或其其他 session；
- 替换、过期、取消、重放、Owner/Relay 重启和设备撤销后失效；
- 不把 Relay URL、Owner code、fingerprint、session token、私钥或其他长期凭据放进用户可读 payload。

邀请 URL/QR 是 deep link 的传输形式，不是普通登录表单字段。Relay 只根据短期 reference 路由到在线 Owner，Owner 才验证 invitation、设备公钥、trust epoch 和权限。

## 已保存连接与会话

浏览器成功加入后保存 connection profile。profile 至少需要支持 `relayUrl`、`nodeId`、`deviceId`、配对 client token、trust epoch 和 Owner identity 绑定；邀请按 `(relayUrl, nodeId)` 选择 profile。具体秘密值必须进入浏览器受保护存储，不进入普通 UI DTO。不同 Owner 使用独立设备密钥和 profile。

session token 只返回一次，服务端只保存哈希。session 受 idle/absolute TTL、设备撤销和 trust epoch 约束。连接测试只能报告 Relay、Owner、E2EE、设备授权和 session 状态，不能改变授权状态。

## 本机 admission 与 WebAuthn origin

本机 Owner WebSocket 只接受通过 loopback peer、精确本地 Host 和 `http://localhost:5173` / `http://127.0.0.1:5173` Origin 检查的连接。服务端为每条通过检查的连接创建短期内存 Owner admission；它不签发 bearer、不写入 session 表，连接关闭即失效。业务方法仍按 Owner 上下文授权。远程 App origin 和 forwarded headers 不扩大本机授权边界。

WebAuthn 只为远程 HTTPS App origin 配置一个 `{ origin, rpId }`：

- RP ID 从 Owner 当前生效的远程配置 `appOrigin` hostname 推导；纯本机运行可不配置远程 origin；
- Relay 只提供 transport，不改变 WebAuthn origin；
- Passkey 只用于已知远程设备的重新认证，不能替代首次设备 enrollment。

`owner.passkey.authentication.verify` 普通重新认证返回 `{ ownerId, token, expiresAt }`；在 recovery-only transport 上，成功后另返回轮换的 `clientToken`。登录入口校验 Owner 身份后保存 session，并在同一 profile 更新 token；身份字段为必需，不以缺失身份的响应完成登录。`owner.enrollment.redeem` 返回 `{ ownerId, deviceId, clientToken, sessionToken, expiresAt, identity }`；`identity` 是 wire 上唯一的 Owner 身份对象，不重复返回可派生的 `nodeId`、`ownerPublicKey`、`trustEpoch`。

## 设备与恢复管理

`owner.remote.configuration.read` 返回 `{ saved, active, restartRequired }`，其中 `saved` 和 `active` 各为 `{ appOrigin, relayUrl } | null`。`owner.remote.configuration.write` 接受 `{ configuration: { appOrigin, relayUrl } | null }` 并返回同型状态；仅已验证的本机 admission 可写，远程调用拒绝。HTTPS origin 和 WSS URL 由 Owner 校验并保存到数据根目录，重启生效；不自动改写前端部署、重启 Owner 或删除既有认证数据。

缺少远程设置文件时 `saved` 使用前后端共享默认部署；显式保存 `null` 为禁用。`owner.remote.configuration.test` 仅限本机 admission，接受 `{ target: 'app' | 'relay', url }`，返回 `{ target, url, status: 'healthy' | 'unavailable', message, relayUrl? }`。App 检查有限大小的 `/remote-deployment.json` 服务声明，Relay 检查有效 v2 WebSocket challenge；均限时五秒、不创建授权、不改变配置。前端将 App 声明的 Relay 与输入的 Relay 比较，配套不一致时提示。

已认证管理方法只覆盖设备列表、单设备/全部设备撤销、生成/查询/取消 enrollment invitation 和 Passkey 配置。`owner.security.status` 返回 `passkeyAvailable`、服务端配置的 `appOrigin: string | null`、`devices` 与 `currentDeviceId`；`owner.enrollment.issue/status` 使用该可信 origin 构造链接。全部撤销只清理远程设备及关联 session，保留 Owner identity 与 trust epoch。没有 remote Passkey 时，新增远程设备依赖当前有效的已配对设备 session 或 Owner 本机/CLI 恢复入口。

Owner code、普通 `remote.loginQr` management request 和 fingerprint 人工确认不属于新 API 契约。协议内部可以保留节点路由和 Owner public key 绑定，但不能把它们重新暴露为远程登录输入。

Relay v2 使用 Owner 本地持有的 ECDSA P-256 身份签署 challenge proof 与 paired token。Relay 不需要 Owner/Relay 共享 admission secret；它验证节点身份、设备 token 和路由字段，但 Owner 仍独占设备授权、Passkey、session 及业务方法。Relay 资源上限、可信代理和来源封禁在 Relay 部署配置中设置。

Relay challenge 的有效期固定为 10 秒。Owner 根据该 challenge 的到期时间与本机接收时间估算 Relay 时钟，将 enrollment reference 注册与 paired token 签发的 `expiresAt` 换算到 Relay 时钟；传输延迟只会保守缩短有效期，避免 Owner 时钟略快时触发 Relay 最长 5 分钟邀请或 30 天 token 的上限。Owner 自身仍独立按本机到期时间校验邀请和 session，不延长邀请或放宽 Relay 上限。

已认证 Owner 可接收业务正文、宿主路径、命令、diff、工具输出和 Interaction 结果；服务端不按内容特征脱敏、替换路径或静默截断。凭据库、私钥和服务端密钥不新增读取入口，认证授权、受控目录检查与资源容量限制继续有效。未知 runtime 通知不建立任意 raw extension 外发通道：Conversation adapter 明确映射或产生诊断，workspace 事件按实际消费者路由。

已认证业务方法的错误使用 Owner 专用 DTO：稳定 `code`、`retryable`、可选 `params`，以及原始 `message?: string`、`details?: string`。仅提取显式 Error/cause 的消息及字符串详情，不返回 stack、请求对象或凭据对象。未认证、握手、admission 和 Relay 错误维持原公开合同；Owner 详细错误不自动进入日志。

`skills.list` 返回 `{ name, path, displayName, description, scope }[]`，scope 为 user/repo/system/admin。创建线程和 `turn.start` 使用 `skills?: { name, path }[]`（最多 32 项、不可重复），不再接受临时 handle；执行前按目标 cwd 重新读取 enabled 技能目录并精确匹配 name/path。没有缓存 TTL，也不保留旧 handle 别名。

Owner 应用协议与 domain event 不维护版本号，前后端共同调整。事件正文包含 `eventId`、`type`、`runtime`、可选关联 ID、`createdAt` 和 object `payload`，由 `@codex-web/protocol/owner` 统一校验。`events.subscribe`/`events.resume` 保留 epoch + sequence cursor；epoch 在进程重启时变化，旧 epoch、过期或超前 cursor 触发 `events.reset`。实时 eventId 必须等于 cursor sequence；非法契约或同 cursor 内容冲突停止消费。事件表直接使用当前结构，不提供旧结构迁移或兼容入口。Relay、IPC 和 runtime manifest 的版本不属于本契约。

Workspace 订阅只交付 Owner 的工作区通知目录（`codex.skills/changed`、项目通知和线程生命周期/配置通知等），不交付 `conversation.change`；实时与 replay 过滤一致。过滤沿用全局 sequence，序号可以不连续。thread 订阅仍按线程交付完整变化。`events.subscribe` / `events.resume` 建立后，服务端在 replay 与缓冲 live 事件交付完毕时发送 `{ method: 'events.synced', params: { cursor } }`；cursor 表示该流已经交付的位置。`stream.open` 本身不表示会话同步完成；reset 后必须重新读取快照。

Owner 远程连接在 E2EE 加密前按连接批量发送 domain stream events：`{ type: 'stream.events', events: [{ streamId, event }, ...] }`。每批最多 128 条、编码后最多 256 KiB，正常批次间隔 50 毫秒；逐条保留内容、cursor 和跨流顺序，接收端先校验整批再交付。单事件帧继续用于本机、终端和控制事件；reset、同步标记、结束与响应不能越过已排队事件。待批处理和发送中内容共同计入连接输出预算；事件积压超限时清理对应流，发送 reset 并重新读取快照，不静默截断，也不自动重发 mutation。

Relay 保留现有节点消息与字节预算。已验证且目标存在的 Owner forward 超额只关闭被寻址 client；client 入站超额关闭该 client。消息/字节预算耗尽使用 `1013 / relay_busy`，socket 输出积压使用 `4002 / slow_consumer`。Owner 控制消息违规或 Owner socket 故障仍可结束节点；关闭与路由清理幂等，原始安全关闭原因传递给受影响 peer，不被 `peer_disconnected` 覆盖。Relay 只记录限额类别、容量数值与安全连接标识，Owner connector 只记录已知公共关闭原因和原生关闭码。

`threads.read({ threadId, projectId? })` 校验线程归属后返回 `{ snapshot, watermark, history }`，其中 `snapshot.watermark` 等于 `watermark.sequence`。`history` 单独标记原生 legacy/paginated 模式、Turn 摘要目录、nextCursor、complete 和 loadedTurnIds；目录元数据不代表正文已加载。paginated 首次读取最多最近 10 个 Turn，超大页逐步减小，必要时退到摘要；legacy 使用原生完整读取。线程详情从该游标订阅；后续变化使用 `conversation.change`（`payload: { change }`），不返回原生 Thread DTO 或 `historyEvents`。收到 `events.reset` 时重新读取快照，再从新游标订阅。SQLite 的 `conversation_events` 保存类型化 change，内容保持原值；不读取或迁移旧 `domain_events` 表。

`threads.history.list({ threadId, projectId?, cursor?, limit? })` 返回 `{ threadId, turns, nextCursor, watermark }`，Turn 为带用户输入/最终回答节选的类型化摘要，按时间正序排列每页；继续游标读取更早页。默认 50、最大 100。`threads.history.items({ threadId, projectId?, turnId, cursor?, limit? })` 返回 `{ threadId, turnId, fragment, nextCursor, watermark }`；fragment 是正文片段和跨消息/活动的 itemOrder，不是 Conversation snapshot，分页不提供 Turn 生命周期。默认 100、最大 200。每次读取重新校验归属；页预算 700,000 字节，缩至单条仍超限则明确失败；浏览器拒绝重复游标与旧 epoch。

Conversation snapshot 与 `conversation.updated` 可携带 `model?: string | null`、`reasoningEffort?: string | null` 和 `modelProvider?: string`，表示线程配置，不作为单个 Turn 的执行遥测。App Server 的 `thread/settings/updated.threadSettings.effort` 映射到 `reasoningEffort`。重新读取线程时恢复持久化的最新 tokenUsage；历史元数据不能覆盖读取响应已确认的更新配置，读取水位之后的通知仍按序应用。`configuration.contextWindow.read` 返回显式配置的正整数容量，未配置时为 `{ modelContextWindow: null, source: 'unavailable' }`，不推测所有模型共有的默认容量。

`thread/status/changed` 的 active/idle/notLoaded 更新 Conversation 活跃状态，systemError 保留单独诊断。已审阅的 `thread/readState/changed`、`thread/goal/cleared`、`turn/moderationMetadata` 不投影到聊天实体；未知通知与无效聊天数据继续产生诊断。`warning` 使用不含原始参数的 `CODEX_RUNTIME_WARNING`，界面单独显示运行警告，不将其描述为正文丢失。

MCP 调用通过 Conversation Activity 的可选 `mcp` 详情传输 server/tool、arguments、progress、result/content/structuredContent 与 error；snapshot 和 live 使用相同 adapter，一次调用一个稳定 Activity。资源只保留元数据，本轮不增加 elicitation 回复契约或 MCP App 执行。

发送、取消、compact 和 Interaction reply 经 `conversation.command` 的 `turn.start`、`turn.cancel`、`conversation.compact`、`interaction.respond` 执行。旧 `threads.send`、`threads.cancel`、`threads.compact`、`threads.status`、`userInput.respond`、`approvals.resolve` 已移除，不提供别名；调用返回 `owner.request.method-not-found`。Workspace 通知仍使用现有 envelope，供 sidebar 和 skills 刷新。

事件 payload 继续受 128,000 UTF-8 字节限制，Owner frame 上限为 1 MiB。超限事件被明确拒绝并记录交付缺口，使订阅 reset；超限响应返回 `owner.protocol.frame-too-large`，不发送截断结果。

## Steer 与本地 Queue

`conversation.command` 新增 `turn.steer`：`conversationId`、`expectedTurnId`、单条 text `input` 及可选 `skills`。Owner 校验线程归属和 skills 后直接调用 App Server `turn/steer`，不进入任务调度队列；返回 `{ turnId }`，必须匹配预期 Turn。请求拒绝为不可自动重试的 Turn 错误，传输失败或无效响应不能推断未执行。没有 Queue RPC。

Owner 请求超时会取消本地等待并向 method handler 传播 abort signal。对于可能已提交的 Turn mutation，超时响应为 `owner.request.timeout`、`retryable: false`，安全错误消息说明运行时可能已收到请求；客户端不得自动重发原输入。该状态不代表 App Server 已取消正在执行的 Turn。

## 独立终端

`terminal.open({ threadId, projectId?, pageToken, cols?, rows? })` 在 Thread 授权目录启动服务端选择的交互 shell，返回 `{ terminalId, threadId, status, token }`。Owner 使用 App Server 独立 `command/exec` PTY，不创建 Turn，不进入 Conversation 或 SQLite。后续 `terminal.input`（deltaBase64）、`terminal.resize`（cols/rows）、`terminal.close` 与 `terminal.subscribe`（after 序号）均要求 terminalId/token/pageToken，并绑定当前 Owner/device。可执行文件、环境和 cwd 不接受浏览器覆盖。

订阅使用专用 `terminal.output`/`terminal.exit` 类型与严格递增 sequence；字节以 base64 传输。单页最多 8 个、Owner 最多 32 个；单次输入/输出块最多 16 KiB、重连缓存 256 KiB、发送队列 1 MiB，超限明确终止。页面仅在内存保存凭据和屏幕状态；短断连宽限 15 秒，刷新不恢复。退出 Owner、撤销设备、删除 Thread、显式终止或 runtime 关闭均清理对应终端。

## 本机管理 CLI

CLI 只通过本机 IPC 连接正在运行的 Owner。未运行时提示先执行 `pnpm server`，不会启动临时 runtime、接管数据库或连接 Relay。仅就绪探测可在五秒内重试；变更请求不自动重试。

支持 `pnpm manage devices list`、`pnpm manage enrollment issue`、`pnpm manage devices revoke <device-id>`、`pnpm manage devices revoke-all`。enrollment issue 显示为“生成登录链接”；不提供 CLI/IPC enrollment cancel。撤销要求交互确认。链接由 Owner 持有，CLI 退出不取消；五分钟过期，生成新链接替换旧链接，Web 仍可取消当前链接。不再提供 auth status、auth sessions revoke-all、enrollment recover、trust reset 或对应 IPC 别名。
