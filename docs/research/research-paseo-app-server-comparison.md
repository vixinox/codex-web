# Paseo 与 Codex Web 的 App Server 对接行为对照

研究日期：2026-11-25。比较对象是本机 `C:/Users/Hello/Desktop/paseo` 与 `C:/Users/Hello/Desktop/codex-web` 的当前源码。没有读取 Git 历史，没有读取 `.data`、真实凭据或真实会话，没有修改实现，没有启动 App Server、daemon 或浏览器。下文的协议依据是仓库保存的 Codex 0.167.0 JSON Schema；没有把 schema 版本当作当前实际运行版本。

## 结论

可以从对照中发现本项目的具体缺陷，但判断依据应当是“本项目自己的生命周期不变量或上游协议被破坏”，不能是“Paseo 做了而本项目没做”。本次确认三项：

1. **P2：进程意外退出后，已加载 Thread 与活跃 Turn 状态没有失效。** 新进程会跳过必要的 resume，状态仍可能显示旧 Turn 活跃。
2. **P2：命令审批的 JSON-RPC response 格式错误。** 发出 `result: "accept"`，而协议要求 `result: { decision: "accept" }`。常规新 Thread 使用 `approvalPolicy: never`，因此该缺陷的常规触发面受限。
3. **P2：Turn start 超时后，同一 Thread 的调度 scope 可能一直被占用。** 生产回调没有把调度器的 AbortSignal 传给 RPC；若子进程活着但不回应该请求，后续同 Thread 请求只排队并超时。

历史分页、取消时清理 shell、进程树终止与能力覆盖还有值得处理的差距，但目前不能仅凭本次证据全部判成已发生的产品故障。

## 行为差异总览

| 边界 | Codex Web 当前行为 | Paseo 当前行为 | 判断 |
| --- | --- | --- | --- |
| 进程与身份 | 每个 Owner/user 一个受管 App Server，各项目共用；独立 CODEX_HOME，Owner Credential 通过公开 `account/login/start` 注入并 `account/read` 验证 | 每个 Agent session 持有 client 与 spawn closure，使用已安装 Codex、用户环境与 Codex Home；另有短生命周期探测 client | 架构取舍。不能因 Paseo 每 session 进程就认定共享进程有错 |
| initialize | `experimentalApi: true`，等待 initialize 再 initialized | 同样握手，另声明 `mcpServerOpenaiFormElicitation: true` | 基本握手一致；额外 capability 与 MCP 支持范围有关 |
| 崩溃恢复 | 删除进程实例并标 failed，但未失效 loadedThreads/activeTurns | 设置 disconnected、清理活跃 Turn/权限，重连检查 loaded list 后 resume | 本项目存在生命周期缺陷，见 F1 |
| Thread 恢复 | 内存 loadedThreads 命中则跳过；否则 `thread/resume({threadId})` | `thread/loaded/list` 确认，resume 使用 `excludeTurns:true`，也处理 archived 恢复 | 本项目缓存必须与进程绑定；省略 excludeTurns 还会返回不使用的历史 |
| 历史加载 | 详情 `thread/read(includeTurns:true)`，投影遍历 turns/items | 先读 metadata/historyMode；paginated 用 `thread/items/list`，legacy 全量读；页面过大缩小 limit | 大历史的性能/可用性差距；单凭 deprecated 不能断言 paginated 必然空白 |
| Turn start | 每 Thread scope 串行“提交请求”，120 秒调度超时；生产 callback 忽略 signal | foreground/pending start admission，90 秒 RPC 超时；发送前可取消 pending start | 本项目取消传播存在缺陷，见 F3；Paseo 的 foreground 模型不是本项目必须照搬的契约 |
| Turn steer | 显式 expectedTurnId，并核验 response turnId；所有 CodexRpcRequestError 映射 invalid request | 区分明确未接收输入的 rejection 与不确定错误，避免错误 fallback 重发 | 本项目未自动 fallback，因此没有证据证明重复发送；错误分类可以更精确 |
| Turn interrupt | 仅 `turn/interrupt(threadId,turnId)` | 等待 pending start/原生 turn id，interrupt 成功后终止该 Turn 启动的后台 terminal，保留其他 Turn 的 terminal | “停止生成”与“停止该任务的 shell”语义不同；是否缺陷需要产品承诺和对应 runtime 实测 |
| 审批/问答 | 接 command/file approval 和 requestUserInput，其余 server request 明确 -32601 | 同类审批/问答，另支持 MCP elicitation 与旧版工具问答别名 | command wire 是缺陷 F2；其他是覆盖范围，不能把旧兼容逻辑照搬回来 |
| 进程停止 | `process.kill()`，返回即结束应用层 stop，无进程树终止/退出等待/强杀升级 | stdin end、进程树终止、2 秒 graceful + 1 秒 force，退出失败可观测 | 清理强度差距；未实测本项目运行时是否遗留子进程 |
| stdout 大包 | Node readline + JSON.parse，没有显式 provider line cap | 128 MiB 帧上限；能关联的大 response 只失败请求，不能重放的通知超限使 session 失败 | 资源控制差距；Paseo 的 128 MiB 数字不应直接成为本项目标准 |

主要源码入口：

- Codex Web：[manager.ts](../../packages/server/src/codex/manager.ts:33)、[startup.ts](../../packages/server/src/codex/process/startup.ts:23)、[rpc-client.ts](../../packages/server/src/codex/rpc-client.ts:39)、[threads.ts](../../packages/server/src/owner/application/threads.ts:78)。
- Paseo：[session 状态](../../../paseo/packages/server/src/server/agent/providers/codex-app-server-agent.ts:3801)、[建立连接](../../../paseo/packages/server/src/server/agent/providers/codex-app-server-agent.ts:4017)、[创建 session](../../../paseo/packages/server/src/server/agent/providers/codex-app-server-agent.ts:8307)、[spawn](../../../paseo/packages/server/src/server/agent/providers/codex-app-server-agent.ts:8256)、[initialize](../../../paseo/packages/server/src/server/agent/providers/codex-app-server-agent.ts:3688)。Paseo 的跨仓库相对链接在某些 Markdown 阅读器中不可跳转；完整根路径见本文开头。

## F1：进程崩溃后没有失效进程所属状态（P2）

**触发条件：** 某 Thread 曾被当前 App Server 创建或 resume；该子进程意外退出；用户再次 Start；再向原 Thread 发送消息。若退出时有活跃 Turn，活跃计数还会残留。

**控制流证据：**

- [manager.ts:48](../../packages/server/src/codex/manager.ts:48) 的 loadedThreads 保存在 manager 上。
- [manager.ts:272](../../packages/server/src/codex/manager.ts:272) 的 ensureThread 在 loadedThreads 命中时直接返回，不检查当前 client。
- 正常 [stop:249](../../packages/server/src/codex/manager.ts:249) 会 clearActivity、删除 loadedThreads；意外 [onClose:329](../../packages/server/src/codex/manager.ts:329) 只过期交互、删实例、reject 调度器并标 failed，没有清理这两类状态，也没有发布活跃 Turn 的终态。
- Paseo 在 [handleUnexpectedTermination:4137](../../../paseo/packages/server/src/server/agent/providers/codex-app-server-agent.ts:4137) 结束本地 Turn 状态并发 turn_failed；[ensureThreadLoaded:4551](../../../paseo/packages/server/src/server/agent/providers/codex-app-server-agent.ts:4551) 根据当前进程的 loaded list 判断 resume。

**验证：** 使用假 Transport 和受管 runtime 的测试路径，启动并 ensureThread 一次，注入 `turn/started`，使 transport 退出，再 start + ensureThread。无真实 API 调用；探针脚本未保存，启动所需的合成 CODEX_HOME 在系统临时目录创建并在结束时清理。观察结果：

```json
{"beforeCrash":{"activeTurns":1,"resumes":1}}
{"afterRestart":{"status":"ready","activeTurns":1,"newProcessResumes":0}}
```

这直接证明旧进程的“已加载”和“活跃”状态越过了进程生命周期。新进程是否最终用何种错误拒绝 turn/start，没有通过真实 runtime 验证；不能把具体错误文本当作已观察事实。

**最小修复方向：** 让进程所属缓存和 activity 在权威的 close 清理路径统一失效；为中途退出的活跃 Turn 发布失败/取消投影。缓存还应关联 client 身份，避免并发旧操作把旧 Thread 又写回新进程缓存。不要只在 UI 隐藏计数。

**既有测试盲点：** [manager.test.ts:100](../../packages/server/src/codex/manager.test.ts:100) 检查退出后创建不同 client，但没有旧 Thread 的 re-resume 与活跃状态终结断言。

## F2：command approval response 没有 decision 包装（P2）

**触发条件：** App Server 发 `item/commandExecution/requestApproval`，Owner 通过 `interaction.respond` 选择 approve/reject/dismiss。当前新建 Thread 强制 never + danger-full-access，因此常规新线程通常不会进入这个分支；恢复具有不同审批设置的既有 Thread 等情况仍需要正确处理。

**协议与实现：**

- 本地 [CommandExecutionRequestApprovalResponse.json](../vendor/codex-app-server/0.167.0/CommandExecutionRequestApprovalResponse.json) 根类型是 object，必填 `decision`。`accept`/`decline`/`cancel` 是 decision 的值，不是整个 result。
- [conversation-commands.ts:110](../../packages/server/src/owner/application/conversation-commands.ts:110) 把 Owner outcome 转为 decision 字符串。
- [events.ts:230](../../packages/server/src/codex/process/events.ts:230) 仅 fileChange 分支包装 `{decision:result}`，command 直接发字符串。
- Paseo [resolvePermission:5263](../../../paseo/packages/server/src/server/agent/providers/codex-app-server-agent.ts:5263) 的 command 和 file 分支都 resolve `{decision:...}`。

**验证：** 假 Transport 注入请求并调用公开 respondToServerRequest，观察：

```json
{"response":{"id":99,"result":"accept"},"schemaType":"object","required":["decision"]}
```

这已足以确认协议不符合，不需要让真实模型执行命令。真实 App Server 对错误格式的表现（拒绝、等待、取消等）未观察，不能承诺某种具体结果。

**最小修复方向：** 根据请求方法编码 response，而不是只记录 fileChange 布尔值。command/file 都应按各自 schema 包装；用户输入继续是 answers object。用上游 response schema 或等价契约断言覆盖最终 wire。

**既有测试盲点：** [manager.test.ts:236](../../packages/server/src/codex/manager.test.ts:236) 明确断言 `{id:42,result:'accept'}`，把错误格式固定成了“通过”的行为。运行该测试成功不能证明上游协议正确。

## F3：Turn start 超时未取消底层等待，同 Thread 后续任务被阻塞（P2）

**触发条件：** `turn/start` 请求发送后，App Server 进程没有退出，但该请求一直不回复。可能来自卡住的服务或丢失响应；本次没有声称线上已经发生。

**控制流证据：**

- [TurnScheduler:98](../../packages/server/src/codex/turn-scheduler.ts:98) 把 task.controller.signal 传给 run。
- 实际 [threads.ts:88](../../packages/server/src/owner/application/threads.ts:88) 和 [conversation-commands.ts:187](../../packages/server/src/owner/application/conversation-commands.ts:187) 使用 `const run = () => client.request(...)`，忽略 signal。
- [rpc-client.ts:47](../../packages/server/src/codex/rpc-client.ts:47) 已支持 AbortSignal，但没有默认请求超时，以上调用也没有传 signal。
- [TurnScheduler:73](../../packages/server/src/codex/turn-scheduler.ts:73) 超时拒绝外层任务并从 activeTasks 删除；scope 仅在 [run.finally:114](../../packages/server/src/codex/turn-scheduler.ts:114) 删除。底层 Promise 永不结束时，scope 不会释放。
- Paseo [startTurn:4932](../../../paseo/packages/server/src/server/agent/providers/codex-app-server-agent.ts:4932) 给 turn/start 90 秒 RPC 超时；[transport.request:307](../../../paseo/packages/server/src/server/agent/providers/codex/app-server-transport.ts:307) 超时删除 pending 并 reject，finally 可结束调用。

**验证：** 直接调用公开 TurnScheduler.enqueue：首任务返回不 settle 的 Promise，同 scope 第二任务应立即返回。探针将超时从真实默认 120 秒缩短到 10–15 ms；观察两个请求都报 `Turn timed out`，第二个 run 从未执行：

```json
{"first":"Turn timed out","active":0}
{"second":"Turn timed out","started":0,"active":0}
```

这是“外层已报超时但 scope 仍占用”的确定性复现。配合生产 run 忽略 signal 的代码，形成实际故障路径。进程关闭能 reject RPC pending，使其最终清理；因此不是机器重启后仍永久存在的持久化锁。

**最小修复方向：** 将调度取消传播给底层 RPC，并明确区分“停止等待回包”与“请求已提交/可能已接收”；不要为了释放 scope 而不加判断地自动重发 prompt。Owner [session-runtime:47](../../packages/server/src/owner/session-runtime.ts:47) 另有 30 秒请求超时，其 context.signal 也需贯通授权后仍可能执行的步骤；超时错误不能等同于模型没有收到输入。

## 需要验证后再定性的差距

### 历史分页与超大 transcript

Paseo [thread-history.ts:140](../../../paseo/packages/server/src/server/agent/providers/codex/thread-history.ts:140) 根据 historyMode 选择分页，100 items/page，遇到超大 response 递减 page size，并防止重复 cursor；legacy 超大历史提供明确错误。其 [transport:10](../../../paseo/packages/server/src/server/agent/providers/codex/app-server-transport.ts:10) 对 stdout 有 128 MiB 上限，不能重放的超大 notification 不会静默丢弃。

本项目 [thread-access.ts:74](../../packages/server/src/thread-access.ts:74) 全量读取详情，[adapter:72](../../packages/server/src/codex/conversation-adapter.ts:72) 遍历 turns，[stdio:46](../../packages/server/src/codex/stdio-transport.ts:46) 没有显式大小边界。[0.167 ThreadReadParams](../vendor/codex-app-server/0.167.0/v2/ThreadReadParams.json) 已将 paginated 全历史 hydration 标 deprecated，并建议 metadata + `thread/turns/list`/`thread/items/list`。但该 schema 同时仍描述 includeTurns 可以带回历史，所以**不能据此断言所有分页 Thread 已经读不到历史**。

应采用合成分页/长历史契约用例或在用户操作的运行时上验证，再决定分页投影接口；不必复制 Paseo 的整套 timeline 缓存。

### Interrupt 与后台 terminal

Paseo 明确记录“turn/interrupt 结束 Turn 但 shell 可能继续”，在 [5584](../../../paseo/packages/server/src/server/agent/providers/codex-app-server-agent.ts:5584) interrupt 成功后，根据该 Turn 记录的 processId 调 [5735](../../../paseo/packages/server/src/server/agent/providers/codex-app-server-agent.ts:5735) terminate，并等待清理后才启动下一 Turn。它避免清空整个 Thread 的 terminal，防止杀掉前一 Turn 有意启动的服务；相关 [测试](../../../paseo/packages/server/src/server/agent/providers/codex-interrupted-turn-terminals.test.ts:1) 覆盖这些边界。

本项目 [cancelConversationTurn:283](../../packages/server/src/owner/application/conversation-commands.ts:283) 只 interrupt，没有对应 terminal 库存或清理。若产品“停止”只承诺停止生成，此实现可以成立；若承诺停止任务启动的命令，需要补充接口和验证。没有本机实际运行证据时，不把 Paseo 的注释直接升级为本项目已发生的故障。

### 进程树退出与启动重试

Paseo [dispose:344](../../../paseo/packages/server/src/server/agent/providers/codex/app-server-transport.ts:344) 先关闭 stdin，等待进程树退出，超时强杀。其 [startup coordinator:73](../../../paseo/packages/server/src/server/agent/providers/codex/app-server-startup.ts:73) 对同 state dir 的 initialize 排队，只对明确 SQLite 初始化错误最多重试三次。

本项目 [stdio.stop:91](../../packages/server/src/codex/stdio-transport.ts:91) 仅 kill，manager.stop 没有等待 child exit。多 session 共用一个进程时，Paseo 的启动竞争场景并不直接等价；但本项目显式重启能否使旧进程/子进程结束，应通过受控子进程 fixture 验证。不能为模仿 Paseo 而引入无差别重试或自动更换凭据。

### Compact 未加载线程

本项目 compact 直接请求 [thread/compact/start:300](../../packages/server/src/owner/application/conversation-commands.ts:300)，没有 ensureThread；Paseo 在相关操作前 ensureThreadLoaded。假服务只可证明本项目没有先 resume，无法证明上游 compact 是否会自行加载。保留为边界待验证项，不列入本次三项明确缺陷。

### 覆盖清单不等于功能支持

本项目 [coverage catalog](../../packages/server/src/codex/fixtures/conversation-schema-coverage.json) 列出 schema union 成员，包含 `mcpServer/elicitation/request`、permissions request、dynamic tool call 等；[isCodexInteractionRequest:34](../../packages/server/src/codex/conversation-adapter.ts:34) 实际只承诺三种交互，其他在 [events.ts:175](../../packages/server/src/codex/process/events.ts:175) 明确 -32601。

Paseo [registerRequestHandlers:4397](../../../paseo/packages/server/src/server/agent/providers/codex-app-server-agent.ts:4397) 多实现 MCP elicitation，但也并非所有上游功能都支持。旧问答 method 兼容、goal、rewind、跨 provider、后台工作面板属于其产品范围，不能直接列为本项目缺陷。当前 Owner-only、API-key-only、never/danger-full-access 的选择也不能因为与 Paseo 默认审批不同就认定为漏洞。

## 验证记录与后续优先级

本次已有测试：

```text
pnpm --filter @codex-web/server exec tsx --test src/codex/manager.test.ts src/codex/rpc-client.test.ts src/owner/application-services.test.ts
27 pass / 0 fail
```

另有三类未保存为文件的合成探针：崩溃后恢复/活跃状态、审批 wire 与本地 schema、调度 scope 超时。它们没有真实 API 调用，不依赖真实 transcript；启动探针使用的合成临时目录已清理。探针足以证明对应边界问题。没有增加测试文件；没有运行全仓 test/typecheck，因为本次只增加研究文档，不实施修复。没有浏览器回归，因此没有对“实际页面完全不可发送”等 UI 表现作已验证声明。

建议先修复 F1、F2、F3，并把探针变为现有 suite 中的契约/生命周期用例。随后验证长历史和停止 shell 的产品语义。暂不迁移为 Paseo 的每 Agent 进程模式、不复制 legacy 协议兼容、不扩展 Guest/多 provider，不以功能数量推断架构质量。
