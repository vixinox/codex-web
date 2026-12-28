# Owner Conversation 与事件契约

本文定义 Owner workspace/Conversation event stream、历史读取和 Turn command 契约。认证与设备边界见[认证契约](owner-authentication.zh-CN.md)；终端及本机管理操作见[运维契约](owner-operations.zh-CN.md)。

## Event stream

Owner 应用协议与 domain event 不维护版本号，前后端共同调整。事件正文包含 `eventId`、`type`、`runtime`、可选关联 ID、`createdAt` 和 object `payload`，由 `@codex-web/protocol/owner` 统一校验。`events.subscribe` / `events.resume` 保留 epoch + sequence cursor；epoch 在进程重启时变化，旧 epoch、过期、超前或跨越内存缓冲缺口的 cursor 触发 `events.reset`。快照 watermark 覆盖对应的 App Server 历史响应；从该位置订阅只回放后续仍保留的增量。无法用权威快照恢复的活跃 Thread 返回可重试错误。事件仅保存在有界 EventHub 内存中，不持久化为事件表。实时 eventId 必须等于 cursor sequence；非法契约或同 cursor 内容冲突停止消费。

Workspace 订阅只交付 Owner 的工作区通知目录（`codex.skills/changed`、项目通知和线程生命周期/配置通知等），不交付 `conversation.change`；实时与 replay 过滤一致。过滤沿用全局 sequence，序号可以不连续。thread 订阅仍按线程交付完整变化。`events.subscribe` / `events.resume` 建立后，服务端在 replay 与缓冲 live 事件交付完毕时发送 `{ method: 'events.synced', params: { cursor } }`；cursor 表示该流已经交付的位置。`stream.open` 本身不表示会话同步完成；reset 后必须重新读取快照。

Owner 远程连接在 E2EE 加密前按连接批量发送 domain stream events：`{ type: 'stream.events', events: [{ streamId, event }, ...] }`。每批最多 128 条、编码后最多 256 KiB，正常批次间隔 50 毫秒；逐条保留内容、cursor 和跨流顺序，接收端先校验整批再交付。单事件帧继续用于本机、终端和控制事件；reset、同步标记、结束与响应不能越过已排队事件。待批处理和发送中内容共同计入连接输出预算；事件积压超限时清理对应流，发送 reset 并重新读取快照，不静默截断，也不自动重发 mutation。

事件 payload 继续受 128,000 UTF-8 字节限制，Owner frame 上限为 1 MiB。超限事件被明确拒绝并记录交付缺口，使订阅 reset；超限响应返回 `owner.protocol.frame-too-large`，不发送截断结果。

## Workspace 与 skill

`skills.list` 返回 `{ name, path, displayName, description, scope }[]`，scope 为 user/repo/system/admin。创建线程和 `turn.start` 使用 `skills?: { name, path }[]`（最多 32 项、不可重复），不接受临时 handle；执行前按目标 cwd 重新读取 enabled 技能目录并精确匹配 name/path。没有缓存 TTL，也不保留旧 handle 别名。

## Conversation snapshot 与 history

`threads.read({ threadId, projectId? })` 校验线程归属后通过 App Server transcript API 返回 `{ snapshot, watermark, history }`。Owner 对原生 history API 分页并受 response-byte 限制。未知 ThreadItem 返回显式协议错误。线程详情从该游标订阅；后续变化使用 `conversation.change`（`payload: { change }`），不返回原生 Thread DTO 或 `historyEvents`。收到 `events.reset` 时重新读取快照，再从新游标订阅。live change 仅保存在有界内存 buffer，Owner 重启或 cursor gap 后从 App Server 快照恢复。

`threads.history.list({ threadId, projectId?, cursor?, limit? })` 返回 `{ threadId, turns, nextCursor, watermark }`，Turn 为带用户输入/最终回答节选的类型化摘要，按时间正序排列每页；继续游标读取更早页。默认 50、最大 100。`threads.history.items({ threadId, projectId?, turnId, cursor?, limit? })` 返回 `{ threadId, turnId, fragment, nextCursor, watermark }`；fragment 是正文片段和跨消息/活动的 itemOrder，不是 Conversation snapshot，分页不提供 Turn 生命周期。默认 100、最大 200。每次读取重新校验归属；页预算 700,000 字节，缩至单条仍超限则明确失败；浏览器拒绝重复游标与旧 epoch。

Conversation snapshot 与 `conversation.updated` 可携带 `model?: string | null`、`reasoningEffort?: string | null` 和 `modelProvider?: string`，表示线程配置，不作为单个 Turn 的执行遥测。App Server 的 `thread/settings/updated.threadSettings.effort` 映射到 `reasoningEffort`。tokenUsage 来自 App Server Thread 响应，或尚在内存缓冲中的最新对应通知；Web 不持久化 Conversation history。历史元数据不能覆盖读取响应已确认的更新配置，读取水位之后的通知仍按序应用。`configuration.contextWindow.read` 返回显式配置的正整数容量，未配置时为 `{ modelContextWindow: null, source: 'unavailable' }`，不推测所有模型共有的默认容量。

`thread/status/changed` 的 active/idle/notLoaded 更新 Conversation 活跃状态，systemError 保留单独诊断。已审阅的 `thread/readState/changed`、`thread/goal/cleared`、`turn/moderationMetadata` 不投影到聊天实体；未知通知与无效聊天数据继续产生诊断。`warning` 使用不含原始参数的 `CODEX_RUNTIME_WARNING`，界面单独显示运行警告，不将其描述为正文丢失。

MCP 调用通过 Conversation Activity 的可选 `mcp` 详情传输 server/tool、arguments、progress、result/content/structuredContent 与 error；snapshot 和 live 使用相同 adapter，一次调用一个稳定 Activity。资源只保留元数据，不增加 elicitation 回复契约或 MCP App 执行。

## Conversation commands

发送、取消、compact 和 Interaction reply 经 `conversation.command` 的 `turn.start`、`turn.cancel`、`conversation.compact`、`interaction.respond` 执行。旧 `threads.send`、`threads.cancel`、`threads.compact`、`threads.status`、`userInput.respond`、`approvals.resolve` 已移除，不提供别名；调用返回 `owner.request.method-not-found`。Workspace 通知仍使用现有 envelope，供 sidebar 和 skills 刷新。

`conversation.command` 的 `turn.steer` 接受 `conversationId`、`expectedTurnId`、单条 text `input` 及可选 `skills`。Owner 校验线程归属和 skills 后直接调用 App Server `turn/steer`，不进入任务调度队列；返回 `{ turnId }`，必须匹配预期 Turn。请求拒绝为不可自动重试的 Turn 错误，传输失败或无效响应不能推断未执行。没有 Queue RPC。

Owner 请求超时会取消本地等待并向 method handler 传播 abort signal。对于可能已提交的 Turn mutation，超时响应为 `owner.request.timeout`、`retryable: false`，安全错误消息说明运行时可能已收到请求；客户端不得自动重发原输入。该状态不代表 App Server 已取消正在执行的 Turn。
