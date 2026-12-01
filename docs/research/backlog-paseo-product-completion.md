# 参考 Paseo 的产品完成度待办

本文把 Paseo 对照结果整理成两类：

- **功能缺失类**：本项目当前没有对应的用户能力，需要先决定是否纳入产品范围。
- **修复类**：本项目已有对应路径，但生命周期、协议、恢复或资源管理方式不够可靠。

优先级含义：

- **P0**：会阻断核心聊天、造成错误执行/重复执行，或破坏明确的协议/状态不变量。
- **P1**：核心产品体验明显不完整，或在常见场景下会造成数据/任务恢复问题。
- **P2**：边界能力、性能、可观测性或后续扩展，暂不阻断基本聊天闭环。

## 一、功能缺失类

这些项目不应因为 Paseo 有对应实现就自动进入本项目；每项都需要确认 Codex Web 的产品目标和 Owner-only 边界。

### F-01 长历史分页与大 Thread 读取

- **优先级**：P1
- **当前状态**：`threads.read` 主要调用 `thread/read({ includeTurns: true })`，再一次性遍历 turns/items；没有 `thread/turns/list`、`thread/items/list` 的分页读取路径。
- **Paseo 参考**：按 history mode 区分 legacy/paginated，按 cursor 读取 items，单页过大时缩小 page size，并检测 cursor 不前进。
- **用户价值**：长对话、图片很多的对话仍能打开；打开历史不会因为单个 JSON-RPC 响应过大而失败。
- **建议范围**：先支持只读历史的分页 adapter 和“历史未完整加载”的明确状态；不要一开始复制 Paseo 的整套 timeline cache。
- **验收**：合成 1 页、多个 page、空 page、重复 cursor、单 page 超限、legacy history 五类 fixture；快照仍能与增量 watermark 正确衔接。

### F-02 独立终端与后台 Terminal 管理

- **优先级**：P1
- **当前状态**：产品主要通过 Turn 触发 Codex 工具执行；没有独立的 `command/exec` 终端工作面，也没有列出、写入、调整大小、终止后台 terminal 的 Owner/UI 能力。
- **Paseo 参考**：提供 terminal pane，并管理 `command/exec`、stdin、resize、terminate 以及 Turn 关联的后台 terminal。
- **用户价值**：用户可以在不创建模型 Turn 的情况下运行命令，查看持续运行的服务，并明确结束它们。
- **建议范围**：先做单 Thread 的 foreground terminal，再做后台任务列表和 terminate；不把终端输出混入 Conversation change，单独定义 terminal stream。
- **验收**：启动命令、输出增量、stdin、resize、退出、异常断线和重新连接后的状态提示；命令权限仍受 Owner 现有 sandbox/approval 策略约束。

### F-03 MCP elicitation 与权限请求交互

- **优先级**：P1（如果要支持真实 MCP/权限工具）；否则 P2
- **当前状态**：当前只把 command approval、file change approval、`item/tool/requestUserInput` 作为可交互 server request；`mcpServer/elicitation/request`、`item/permissions/requestApproval`、`item/tool/call` 等请求明确返回 unsupported。
- **Paseo 参考**：对 MCP elicitation、权限请求和异步问题提供统一 pending request 生命周期。
- **用户价值**：MCP 工具需要用户确认 URL、权限或结构化输入时，Turn 不会卡死或直接失败。
- **建议范围**：先把 elicitation 映射成类型化 Interaction；权限请求复用 approval UI，但保留 grant scope、network/filesystem 等结构化详情；`item/tool/call` 需要另定安全边界，不应直接开放任意调用。
- **验收**：打开、回答、取消、断线过期、Turn interrupt、重复 request id 和不支持字段的明确错误；不得把原始请求对象直接外发。

### F-04 Thread 元数据与分支工作流

- **优先级**：P2
- **当前状态**：已有 list/read/archive/unarchive/delete、turn steer 和 compact；没有面向用户的 title/name、goal、pin、fork/rewind 等完整 Thread 工作流。
- **Paseo 参考**：支持 Agent 标题、goal、pin、fork、rewind，以及从 Agent 列表进入运行态/历史态。
- **用户价值**：用户可以整理大量 Thread，在尝试方案前分支，回退错误上下文，并恢复明确的工作目标。
- **建议范围**：先补 title/name、pin 和 fork；rewind 必须先定义“是否修改 Codex 原生 transcript”和权限/事件语义，再实施。
- **验收**：元数据持久化、列表排序/筛选、fork 后父子关联、归档与恢复、事件重连；不把 Paseo 的 Agent parent/child 语义直接等同于 App Server `thread/fork`。

### F-05 更完整的 Agent/子 Thread 编排

- **优先级**：P2，暂缓实现
- **当前状态**：Conversation model 已能表达 agent link，但 Owner API/UI 没有 Paseo 那样的多 Agent 编排、子 Agent 状态聚合和父任务结果回收。
- **Paseo 参考**：并行 Agent、worktree、子 Agent 消息和统一 Agent timeline。
- **用户价值**：大型任务可以拆分并行处理，父 Thread 能看到子任务进度和结果。
- **建议范围**：先做只读 child link/status 聚合，再决定是否提供创建 child Thread、worktree 和跨 Thread 消息。不要把“支持 `thread/fork`”误宣传为完整多 Agent 编排。
- **验收**：父子生命周期、取消传播、权限边界、资源配额、重连恢复和 child failure 聚合。

### F-06 进程/运行时诊断与可恢复启动

- **优先级**：P2
- **当前状态**：已有 runtime manifest、版本校验和 smoke test；缺少面向用户的启动诊断、stderr 摘要、最近一次失败原因、可控重试和启动中断状态。
- **Paseo 参考**：区分 provider 启动失败、SQLite state 初始化失败、连接断开，并在安全范围内提供重试/恢复信息。
- **用户价值**：用户知道是凭据、runtime、Codex Home、provider 还是进程本身失败，而不是只看到“Codex unavailable”。
- **建议范围**：先补结构化 lifecycle error 和诊断面板；只对明确可恢复的错误重试，不做无条件自动重启。
- **验收**：启动失败、认证失败、进程退出、runtime 校验失败、重试中和最终失败都能给出稳定 code、retryable 和安全详情。

## 二、修复类

这些项目针对本项目已经存在的实现。它们应优先于大规模扩展功能。

### R-01 App Server 意外退出后清理旧进程状态

- **优先级**：P0
- **问题**：`loadedThreads` 和活动 Turn 状态属于旧 App Server client，但意外 `onClose` 路径没有清理；新进程可能跳过 `thread/resume`，UI 还会显示旧活动 Turn。
- **证据**：`packages/server/src/codex/manager.ts` 的 loaded Thread 缓存与 close 路径；合成 Transport 已复现旧 active count 残留和新进程不 resume。
- **修复方向**：让 loaded cache 与 client generation 绑定；close/restart 统一清理 active turns、pending interactions、loaded threads；为未正常结束的 Turn 发布失败/取消 change。
- **验收**：崩溃后旧 Thread 必须在新 client 上重新 resume；旧 Turn 不得继续计入 active count；旧 client 的迟到事件不能写入新 client 状态。

### R-02 修正 command approval 的 App Server wire 格式

- **优先级**：P0
- **问题**：`item/commandExecution/requestApproval` 当前发送裸字符串 `"accept"`，而 0.167.0 schema 要求 `{ decision: "accept" }`。file change approval 已包装，command approval 没有。
- **证据**：`packages/server/src/codex/process/events.ts` 的 `respondToServerRequest`；`docs/vendor/codex-app-server/0.167.0/CommandExecutionRequestApprovalResponse.json`。
- **修复方向**：Pending request 保存 request method/type，command 和 file change 都按各自 schema 编码；user input 保持 answers object。
- **验收**：command 的 accept/decline/cancel、file change 的四种 decision、user input answers 都通过最终 JSON-RPC wire contract；改写当前把裸字符串当预期的测试。

### R-03 Turn start 超时必须释放同 Thread 调度 scope

- **优先级**：P0
- **问题**：scheduler 把 AbortSignal 传给 task，但 `threads.ts` 和 `conversation-commands.ts` 的 `run` 忽略 signal；底层 RPC 不响应时，外层 timeout 已返回，scope 仍被占用，后续同 Thread Turn 排队并继续超时。
- **证据**：`packages/server/src/codex/turn-scheduler.ts`、`packages/server/src/codex/rpc-client.ts` 与两个 `turn/start` 调用点；短超时合成探针已复现。
- **修复方向**：把 scheduler signal 传给 `client.request`；RPC abort 时移除 pending request；向调用方明确“请求已取消等待，但是否已被 App Server 接收可能未知”，禁止不确定时自动重发原 prompt。
- **验收**：第一个 Turn 超时后同 Thread 的后续 Turn 能运行；底层迟到 response 不改变新状态；不产生重复 Turn；进程退出仍能清理 pending request。

### R-04 Thread 相关操作统一保证 loaded/resumed

- **优先级**：P1
- **问题**：`turn.start`、`turn.steer` 等路径会显式 ensure Thread，但 `thread/compact/start` 直接发给 client；对未加载 Thread，行为依赖 App Server 未明确承诺的内部处理。
- **修复方向**：为 compact、steer、需要 loaded Thread 的后续方法统一走一个 `ensureThreadLoaded` seam；缓存命中时关联当前 client，并在必要时用 `thread/loaded/list` 校验。
- **验收**：新进程、刚读过但未 resume 的 Thread、归档后 unarchive 的 Thread 都能得到明确的 loaded/not-found 错误；compact 事件能被当前订阅收到。

### R-05 进程停止改为 graceful、可等待、可清理进程树

- **优先级**：P1
- **问题**：`stdio-transport.ts` 的 `stop()` 直接 `process.kill()`，没有关闭 stdin、等待退出、超时升级或 Windows 子进程树清理。
- **Paseo 经验**：先 graceful shutdown，再等待，最后强杀进程树；把退出原因和 stderr 摘要带回生命周期状态。
- **修复方向**：实现单一 stop promise；先结束 stdin/发送可用的 shutdown 信号，等待短 grace period，再按平台清理进程树；close 路径幂等。
- **验收**：正常 stop、restart、server shutdown、子进程存在、重复 stop、启动失败半初始化都不会遗留 Codex 子进程或悬挂 Promise。

### R-06 为 provider stdout/JSON-RPC 增加有界资源策略

- **优先级**：P1
- **问题**：Node `readline` 逐行解析，没有显式 provider line/frame 上限、响应过大分类和通知丢失策略。
- **Paseo 经验**：对 provider stdout 设置上限；可关联的超大 response 只失败对应请求，不可安全重放的超大通知使 session 进入明确失败。
- **修复方向**：定义 Owner/App Server 可接受的最大 JSONL 行和 stderr tail；超限时区分 response、notification、server request，记录诊断但不写入原始敏感内容。
- **验收**：超大 history response、超大 agent message delta、恶意无换行输出、正常边界值都能得到稳定错误和清理行为。

### R-07 明确 Turn interrupt 的“停止”语义并清理归属 terminal

- **优先级**：P1（若产品承诺停止命令）；P2（若只承诺停止生成）
- **问题**：当前 cancel 只调用 `turn/interrupt`，没有记录/终止该 Turn 启动的后台 terminal。
- **修复方向**：先在产品契约中选择两种语义之一：A. 只停止模型 Turn；B. 同时终止该 Turn 创建的 terminal。若选 B，按 Turn 记录 processId，终止时只清理该 Turn 的进程，不影响其他 Turn 的服务。
- **验收**：interrupt 中、Turn 已完成、重复 cancel、已有独立 terminal、进程断线等场景均有明确结果；不误杀其他 Thread/Turn 的进程。

### R-08 扩充 Interaction 生命周期和 unsupported request 的产品化处理

- **优先级**：P1/P2，取决于 F-03
- **问题**：未支持的 server request 当前统一返回 `-32601`；对用户而言可能只是 Turn 失败，缺少“需要升级/该功能未启用”的可读状态。
- **修复方向**：先保留 fail-closed；把 unsupported request 投影为安全 diagnostic，并记录 method capability；实现 F-03 后再逐项开放，不要建立任意 raw extension 通道。
- **验收**：unsupported request 不会卡住 pending interaction；用户能看到可操作提示；未知 method 不泄漏原始 payload；能力清单和错误 code 一致。

### R-09 将进程恢复测试从“新 client”扩展到状态不变量

- **优先级**：P1
- **问题**：现有 manager 测试验证退出后会创建新 client，但没有验证旧 Thread 重新 resume、active Turn 终态、迟到事件隔离；approval 测试还固定了错误 command wire。
- **修复方向**：把 F1/R1、R2、R3 的测试加入现有 lifecycle/contract suite，使用假 Transport 和临时目录，不启动真实 App Server。
- **验收**：测试能在故障修复前失败、修复后通过；覆盖 close、restart、abort、late response、duplicate request 和 cleanup。

## 建议执行顺序

1. **先做 R-01、R-02、R-03**：这是已经有明确证据的状态/协议缺陷，直接影响恢复、审批和后续发送。
2. **再做 R-04、R-05、R-06、R-09**：统一 Thread 加载边界，补进程和资源清理，并把修复固化为测试。
3. **随后做 F-01、F-02、F-03**：长历史、终端和 MCP/权限交互是最能提高产品完成度的三项能力。
4. **最后评估 F-04、F-05、F-06 与 R-07、R-08**：它们需要更明确的产品范围、UI 设计或 App Server 能力验证。

## 明确暂不做的事情

- 不因为 Paseo 是每 Agent 一个进程，就把本项目改成同样的进程拓扑；当前按 Owner/user 共享 App Server 是可行架构。
- 不复制 Paseo 的机器级密码、账户或旧兼容登录流程；本项目已有单 Owner、设备、session 和 Passkey 契约。
- 不为了“功能数量一致”恢复 Guest、旧 `/api/*`、匿名或已移除的兼容流程。
- 不在没有真实 runtime/fixture 证据前，断言分页 history 一定丢失，或 compact 在未加载 Thread 上一定失败。
