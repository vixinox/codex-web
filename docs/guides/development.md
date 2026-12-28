# 本地开发

## 环境与启动

- Node.js 20.19+ 或 22.12+、pnpm，以及可从 `PATH` 启动的 Codex CLI。
- `pnpm install` 安装 workspace 依赖。本机首次运行不要求配置 `.env`。
- 在独立终端运行 `pnpm dev` 和 `pnpm server`；Vite 使用 `5173`，Owner 使用 `3000`。
- 打开 <http://localhost:5173> 或 <http://127.0.0.1:5173>。本机授权由 Owner 校验实际 loopback peer、Host 和 Origin；不要用反向代理或 forwarded headers 扩展该边界。

Agent 为开发或验证启动服务前，先检查对应默认端口（Vite `5173`、Owner `3000`；其他服务使用其文档规定的端口）。默认端口未占用即表示用户已授权 Agent 自行启动任务所需服务，无需再次询问；端口已占用时优先复用适用实例。如果任务需要重启且端口已占用，先询问用户如何处理，不自行终止进程或改用其他端口。Agent 必须记录自己启动的服务，并在任务全部完成后清理这些服务、子进程和临时资源；已有服务未经用户授权不得停止或重启。

Owner 使用显式 `CODEX_HOME`，或操作系统用户默认 Codex Home，并在该目录旁创建 `.codex-web` 保存 Owner identity、remote trust、设备和 session。Project、Thread 与 transcript 由 Codex App Server 管理。Owner 不创建或修改 Codex Home 数据库，也没有 Web 数据库 reset 命令。

## 远程开发

运行 `pnpm server` 即使用内置 App/Relay 默认地址，交互终端在 Relay 就绪后显示一次性登录链接和二维码。普通远程使用不需要启动 Vite 或配置 `.env`。需要本机工作台或开发时另运行 `pnpm dev`，访问 localhost:5173。

自定义地址在本机 Settings → Connection 解锁、测试并确认保存，重启 Owner 生效；远程仅可查看。默认地址和前端服务 descriptor 来自共享部署配置。自部署需修改 `packages/protocol/src/deployment.ts` 并构建发布前端，详情见[远程访问指南](remote-access.md)。原有远程地址环境变量不再读取；Relay 运维参数仍在 `.env.example` 中。

## 代码定位

- 浏览器入口与页面：`packages/app/src/app/entry/`、`composition/`。
- Chat 状态和展示：`packages/app/src/app/chat/session/`、`projection/`、`ui/`。聊天维护规则在该目录的 `AGENTS.md`。
- Owner 业务用例：`packages/server/src/owner/application/`；模块状态所有权与 450 行架构预算见 `packages/server/AGENTS.md`。
- Codex 集成/runtime：`packages/server/src/codex/`。
- Relay 与共享协议：`packages/relay/src/`、`packages/protocol/src/`。

## 检查

服务端默认使用 `LOG_LEVEL=info`，不输出逐条 Codex RPC 消息。排查协议时可临时以 `LOG_LEVEL=debug` 启动 `pnpm server`，开启有界结构摘要；不记录正文或认证值。未开启 debug 时也不计算摘要。连接、进程生命周期与异常继续使用现有 info/warn/error 日志。

受影响包优先运行对应 `pnpm test:*` 命令。全量测试为 `pnpm test`（包含工具测试），类型检查为 `pnpm typecheck`（包含各包测试/fixture 和 JS 工具的 `typecheck:tools`）。`pnpm lint` 要求第一方生产、测试和工具代码零错误、零警告。里程碑使用 `pnpm quality:check` 检查耗时回归；维护和重新校准方式见[测试规范](testing.md)。Server 架构范围检查可单独运行 `pnpm lint:architecture`。

TypeScript 格式使用 Oxfmt：`pnpm exec oxfmt --check <touched-ts-files>`。获授权提交前按仓库指引运行 `pnpm lint:staged`；它严格检查暂存快照，配置改变时覆盖整个快照范围，不忽略历史警告。

## App Server schema

运行 `pnpm schema:update` 检查上游最新 stable，并优先复用匹配版本的本机 Codex CLI generator 或缓存。首次缺少对应 generator 时，脚本会下载并校验官方 CLI；schema 写入 Git 忽略的 `.cache/codex-app-server/<version>/`。命令只生成 schema，不把上游新 union 成员自动认定为已支持。完整约束和 review 流程见[App Server 契约指南](../contracts/codex-app-server.md)。
