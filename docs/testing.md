# 测试规范

本文档是当前测试的唯一规范入口。测试数量和历史实施文档中的通过数量不是质量目标；测试必须对应当前 Owner-only 产品的行为、模块边界或安全不变量。

## 测试分层

### Fast unit

用于纯函数、reducer、parser、projection、状态转换和错误映射。优先使用合成输入，不启动 Fastify、Relay、Codex runtime、浏览器或数据库 schema 工具。

### Contract

用于 Owner/Relay/Protocol wire parser、Conversation change、Codex adapter、已承诺的 App Server schema catalog 和 adapter conformance。每个跨模块不变量只指定一个主要归属边界，其他层只验证自己的转换责任。

### Boundary

用于 Owner authentication、device trust、ownership、security projection、Relay admission、错误 DTO 和公开日志约束。边界测试必须断言不会泄漏凭据、原始 payload、路径或内部对象。

### Persistence and lifecycle

用于 SQLite schema、event store、cursor/replay/reset、restart、runtime manager、WebSocket、Relay connection、timeout 和 cleanup。此类测试可以慢，但必须使用最小 fixture；不能让每个普通行为测试重复执行 schema 初始化或启动外部进程。

### Manual acceptance

用于登录、聊天流、历史打开、审批/用户输入、断线恢复、设备 enrollment、设备撤销和浏览器布局。手工验收不能替代协议、安全、持久化和纯逻辑自动化测试。

## 新增测试准入

新增测试前必须能回答：

1. 它保护哪个当前行为、边界或不变量？
2. 失败时会阻止哪一种真实回归？
3. 该行为是否已经在更便宜或更合适的边界验证？
4. 它是否能用纯函数、合成 adapter 或轻量 fixture 验证？
5. 生产行为删除或重构时，谁负责删除或改写它？

禁止以下测试：

- 只为提高测试数量或覆盖率数字；
- 只断言源码文本、import 写法、私有变量名或内部调用顺序；
- 只测试简单 getter/setter、类型系统已经保证的分支或重复 fixture；
- 只固定当前按钮、标题、提示、占位符或翻译全文，导致正常改文案必须同步改测试；
- 只验证第三方语法高亮的 class/color、对象属性顺序、无业务意义的引用恒等或编码细节；
- 为页面、renderer、截图、React DOM 流程新增自动化测试，除非任务明确要求；
- 恢复已移除的 Guest、旧 `/api/*`、preview、匿名或历史兼容流程；
- 把真实凭据、真实 workspace 路径、原始 Codex capture 或敏感日志写进测试产物。

行为断言优先于实现断言。测试应通过公开模块接口和 UI-facing model 验证行为；不得为了测试而导出生产私有实现。

精确字符串可以是必要契约：协议方法/code、DTO discriminant、用户输入、Markdown、命令、原始错误正文和路径都可以精确比较。产品描述和提示的措辞通常不属于契约。错误测试应验证错误类型/code/cause、输入保真、是否允许重试、状态和存储结果，不锁定附加指引全文。不要为了保住一条文案测试而新增生产文案 ID 或恢复分类。

断言必须能够识别它声称保护的错误：回放检查最终内容，刷新检查改变后的 model，串行输入用未完成的第一次确认拦住后续请求，失败事务检查没有提前保存及旧凭据仍在。仅 `ready`、调用次数或“没有抛错”不能代替这些结果。缓存、Queue claim 和不可变快照的引用可以有明确生命周期责任；简单透传对象的 identity 不构成该责任。每个跨模块行为有一个主要测试归属，下游只验证自己的转换、cursor/reset、隔离或生命周期。

这些问题在设计和 review 中回答即可，不要求每条测试填写模板，也不以删掉多少测试作为验收。对复杂或此前无效的测试，可临时替换一个明确错误实现，确认相关断言失败后立即恢复；不要把源码扫描或整套 mutation framework 加进日常套件。

## 静态检查与例外

`pnpm lint` 对生产、测试、fixture、`.integration.ts` 和工具代码要求零错误、零警告；`pnpm typecheck` 包含所有 package 的测试和 fixture，并通过 `pnpm typecheck:tools` 检查第一方 JS 工具及工具测试的 JSDoc。测试目录不享有全局排除，不能新增 warning baseline、关闭严格类型或用 `as never`/不完整服务强转绕过检查。

Fixture 使用真实接口检查和完整默认实现；未使用的服务方法默认抛错，避免意外调用被静默接受。生产依赖接口只可缩小到其真实消费的能力，不能为了 fixture 把必要成员改成 optional。名义 ID 的构造、跨 Node/DOM 加密类型以及调用方选择的泛型 RPC 返回值等确需断言的边界，应集中处理并解释理由。Conversation ID 使用所属模块的命名构造函数；构造只赋予名义类型，不替代调用方的外部输入验证。

规则例外必须局部、具体、能说明边界。分页、加密和重试等必须有序的等待可以局部说明；不允许以“这是测试”为由整文件禁用。未使用的 suppression 也会失败。Vitest 禁止 focused/disabled tests，并检查 Promise 断言；`resolves`/`rejects` 必须被等待或返回。新增的 Vitest 风格规则不要求每个 mock 显式泛型、不强制错误文案匹配，也允许有实际输入分支的断言；这不减免已有类型、异步和正确性规则。

`pnpm lint:staged` 在临时目录重建 Git index 内容、按 package tsconfig（工具使用 tools tsconfig）检查，未暂存文件和配置不能改变其结果。它不减去 HEAD 已有 warning；配置、tsconfig、package/lock/workspace 或 runner 改动时检查 index 中全部适用代码。删除和纯文档改动可不执行代码 lint。不要为验证它而暂存用户其他工作；runner 自身使用隔离临时仓库验证这些行为。

## Fixture 与速度

- Fast unit 和 contract 测试默认不访问网络、不启动进程、不执行 `drizzle-kit`。
- SQLite 测试复用轻量临时数据库 fixture；真实 schema 初始化只在专门的 database/startup 测试中验证。
- 进程、socket、timer、临时目录和数据库必须在测试结束时关闭或删除；失败也必须 cleanup。
- 使用 fake timers 必须在 `finally`/测试 cleanup 中恢复真实时钟，避免失败污染其他案例；只模拟当前边界需要控制的 timer。
- 需要异步等待时优先使用可控 promise/事件，不使用无上限轮询或不必要的真实 sleep。
- 大型测试文件按单一边界拆分；一个文件同时验证状态机、React 生命周期、transport wiring 和页面展示时，应先下沉纯逻辑，再保留少量生命周期测试。

## 运行命令

`pnpm test` 是全仓入口，覆盖 Server、Protocol、Relay、Conversation、Telemetry、App 和 `test:tools`。单独运行 `pnpm test:tools` 验证工具链。

日常开发运行受影响包的测试，例如 `pnpm test:server`、`pnpm test:protocol` 或 `pnpm test:frontend`。`pnpm test:core` 是核心 Server/Protocol/Relay 快速入口，不代表全仓通过。

质量命令的耗时由 `pnpm quality:report` 观测，由 `pnpm quality:check` 在里程碑检查时阻断明显回归。观测与基线覆盖 `lint`、`typecheck`、`test:tools`、`test:core` 和 `test`；里程碑门禁串行运行 `lint`、`typecheck` 和全量 `test`，避免重复执行后两者已涵盖的工具/核心测试。日常增量开发仍直接运行受影响包的原命令。首次使用或工具链/机器性能发生有证据的变化时运行 `pnpm quality:calibrate --reason "<reason>"`，该命令先预热，再对每个命令串行采样三次并写入提交的 `quality/timing-baseline.json`。基线不会自动滚动。里程碑检查要求基线存在且格式有效。

门禁使用墙钟时间：超过绝对上限，或比同环境基线慢 50% 以上且至少多 5 秒，`quality:check` 才失败；较小变化只报告。底层命令的失败始终失败并保留其退出码。基线缺失或运行环境（Node/pnpm、OS、CPU、内存等）不一致时只报告“未建立耗时验收”，不套用异机阈值；基线格式损坏则直接失败。`.quality/` 下只保留本机最近 20 份报告，不进入版本库。

提交里程碑前运行：

```text
pnpm test
pnpm typecheck
pnpm lint
pnpm lint:architecture
pnpm exec oxfmt --check <touched-ts-files>
pnpm lint:staged
pnpm quality:check
```

不提交的实施验证不需要暂存文件；使用全仓 `lint` 和隔离 runner 测试。Oxfmt 的全仓入口为 `pnpm format:check`。

没有实际 `.integration.ts` 测试文件时，不得保留空的 integration 命令或把命令成功当作集成验证。

## 清理与复核

功能删除、协议切换、架构迁移和大规模重构必须同时审查相关测试。测试只能归入以下结果之一：

- 保留：仍保护当前行为或安全边界；
- 合并/改写：行为有价值，但重复、过重或锁定实现细节；
- 删除：行为已移除、没有当前输入来源，或由更合适的测试完全覆盖。

名称包含 `legacy`、`removed` 或 `compat` 不是删除依据。必须先确认它是否保护当前仍会遇到的旧数据库拒绝、用户数据迁移或协议反探测行为。

测试清理和类型修复默认保留现有产品行为。若修复改变非法响应的处理、浏览器能力要求或其他运行语义，应单独说明并验证；不能把行为变化藏在“通过 lint/typecheck”之中。清理时一并删除仅剩测试消费者的退休实现，不保留无来源的适配层。

测试代码量、测试项数量和覆盖率都不是单独的成功标准。清理后的验收重点是：关键边界仍有测试、定向反馈更快、重复 fixture 减少、失败能指出真实行为回归。
