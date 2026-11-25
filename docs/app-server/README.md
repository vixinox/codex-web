# Codex App Server 协议入口

项目默认使用 GitHub 最新 stable 的 Codex App Server。当前 Conversation 覆盖清单审阅到 **0.167.0**（Git tag `rust-v0.167.0`）。运行 `pnpm schema:update` 会检查最新 stable 并在本机生成对应 JSON Schema 到 `docs/vendor/codex-app-server/<version>/`，同时更新被忽略的 `current-version.txt`；它不会自动把新增 union 成员标为已审阅。实现不凭猜测使用未验证的内部格式；每个下载的 App Server runtime 都必须通过 SHA-256、文件结构、版本输出和 JSON-RPC smoke test。

schema 文件用于观察上游结构，不等同于本项目已经支持或审阅了该版本的每个 union member。生成器优先使用版本匹配的本地 Codex CLI 或缓存；没有匹配项时才下载并校验官方 CLI。脚本只生成 JSON Schema，不改受管 App Server runtime manifest。生成后人工比较 coverage delta，确认行为和映射后再单独更新覆盖清单与测试。

`0.153.0` 快照仍保留在 vendor 目录中，作为历史参考。运行时更新仍由受管 manifest 根据 GitHub stable release 动态检查，schema 快照版本不代表运行时被永久固定在该版本。

- 官方文档：<https://learn.chatgpt.com/docs/app-server>
- 协议原始资料：[`../vendor/`](../vendor/)

runtime 验证失败时服务 fail closed；浏览器只访问 Owner WebSocket Gateway，不直接连接 App Server；Owner WS 与外围 HTTP 契约见 [`../api/README.zh-CN.md`](../api/README.zh-CN.md)。

Owner runtime 将 `thread/resume` 作为当前 client 的 Thread 加载边界，并使用 `excludeTurns: true` 避免重复投影历史 Turn。共享加载请求最多等待 30 秒；Owner 请求取消只结束该调用者的等待。Turn interrupt 成功后，Owner 只终止该 Turn 已观察到的后台 terminal processId；其他 Turn 的进程不受影响。provider stdout 每条 JSONL 行最多 128 MiB；可明确关联到 pending RPC 的超大响应只失败对应请求，无法安全分类的帧会关闭 runtime。
