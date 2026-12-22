# Codex App Server 协议入口

Owner 从 `PATH` 启动用户安装的 Codex App Server，并使用显式 `CODEX_HOME` 或操作系统用户默认 Codex Home。Owner 不安装或更新 Codex runtime。当前仓库 Conversation 协议覆盖清单审阅到 **0.167.0**（Git tag `rust-v0.167.0`）；运行时行为由所安装 Codex 版本决定。运行 `pnpm schema:update` 会检查最新 stable 并在本机生成对应 JSON Schema 到 `docs/vendor/codex-app-server/<version>/`，同时更新被忽略的 `current-version.txt`；该工具生成 schema，不更新或验证 Owner runtime。

schema 文件用于观察上游结构，不等同于本项目已经支持或审阅了该版本的每个 union member。生成器优先使用版本匹配的本地 Codex CLI 或缓存；没有匹配项时才下载并校验官方 CLI。生成后人工比较 coverage delta，确认行为和映射后再单独更新覆盖清单与测试。生产 Owner 只启动本机 PATH 上解析到的 Codex CLI。

`0.153.0` 快照仍保留在 vendor 目录中，作为历史参考。schema 快照版本不固定生产 CLI 版本。

- 官方文档：<https://learn.chatgpt.com/docs/app-server>
- 协议原始资料：[`../vendor/`](../vendor/)

必需 App Server capability 不可用时 Owner fail closed；浏览器只访问 Owner WebSocket Gateway，不直接连接 App Server；Owner WS 与外围 HTTP 契约见 [`../api/README.zh-CN.md`](../api/README.zh-CN.md)。Conversation live event 只在 Owner 的有界内存缓冲中保留，不持久化到 Web 数据存储。

Owner runtime 将 `thread/resume` 作为当前 client 的 Thread 加载边界，并使用 `excludeTurns: true` 避免重复投影历史 Turn。共享加载请求最多等待 30 秒；Owner 请求取消只结束该调用者的等待。Turn interrupt 成功后，Owner 只终止该 Turn 已观察到的后台 terminal processId；其他 Turn 的进程不受影响。provider stdout 每条 JSONL 行最多 128 MiB；可明确关联到 pending RPC 的超大响应只失败对应请求，无法安全分类的帧会关闭 runtime。
