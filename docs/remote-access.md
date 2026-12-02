# 远程访问

远程浏览器经公共 Relay 连接本机 Owner。每个 Owner 实例保留自己的身份、设备、session、项目和 runtime；多个 Owner 可共用 Relay 并由节点身份隔离。Owner 对 Owner 方法和设备授权作最终判断；Relay 验证签名身份及接入凭证，再转发端到端加密帧和短期 enrollment reference，不保存 Owner 业务内容。浏览器和 Owner 可以不经 Relay 在同一台机器上通过受限 loopback origin 使用。

## 部署配置

Owner 首次启动默认接入项目内置的 `https://codex.vixinox.com` 与 `wss://relay.vixinox.com/ws`，不要求 `.env`。地址集中在 `packages/protocol/src/deployment.ts`，前端和 Owner 共用。运行 `pnpm server` 后，交互终端会在 Relay 就绪时显示一次性链接与二维码；无交互服务日志不输出登录凭据，可另运行 `pnpm manage enrollment issue`。网络失败保留地址并显示状态，不自动清空或关闭远程。

本机 Settings → Connection 默认锁定地址，首次加载自动测试。点击 Edit 才能修改；每行 Test 检查当前输入，保存前确认新地址、重启和 Passkey 影响。自定义值保存到 `CODEX_DATA_ROOT/remote-settings.json`，重启生效；显式禁用保留为 `remote: null`，缺文件才使用内置默认。只有经服务端本机 admission 校验的连接可修改或发起服务探测，远程设备只读。

App 检查请求同 origin 的 `/remote-deployment.json`，校验服务标识、协议版本和声明的 Relay；Relay 检查实际 WebSocket v2 challenge，不登记设备。失败用红色提示，允许用户确认后保存暂时不可达的配置。检查成功只表示服务响应符合预期，不代表设备登记或 Owner session 成功。前端构建自动发布 descriptor，旧版部署缺少它会提示未通过检查，需要发布新版前端。

自部署者修改共享默认地址后重新构建前端并运行匹配配置的 Owner。Owner 页面覆盖仅影响该 Owner，不修改已经发布的前端。旧 `CODEX_APP_ORIGIN`、`CODEX_REMOTE_RELAY_URL`、`VITE_RELAY_URL` 均不再读取。App 地址只接受 HTTPS origin，其 hostname 决定 WebAuthn RP ID；更换域名需重新配置 Passkey，不自动删除设备或其他数据。Owner 私钥另存于 `remote-trust.json`，Relay 无共享接入 secret。

Owner 仅向 Relay 建立出站 WSS 连接，不监听公网入站服务；TLS 在 Relay 或其反向代理终止。Relay 默认监听 `127.0.0.1:8787`。可设置 `RELAY_MAX_CONNECTIONS`、`RELAY_MAX_CONNECTIONS_PER_SOURCE`、`RELAY_CONNECTIONS_PER_MINUTE`、`RELAY_CONNECTION_BURST`、`RELAY_MAX_FRAME_BYTES`、`RELAY_TRUSTED_PROXIES`、`RELAY_BLOCKED_NODES` 和 `RELAY_BLOCKED_SOURCES`；节点数、pending、客户端数、队列与聚合预算采用有界内部默认值。通过 `pnpm --filter @codex-web/relay dev` 启动开发 Relay。

## Cloudflare 前端部署

仓库根目录的 `wrangler.jsonc` 将 `packages/app/dist` 发布为 Workers Static Assets，并启用 SPA 路由回退，支持直接访问和刷新 `/startup`、`/login`、`/app`。此部署只托管前端；Owner 仍在本机运行，Relay 单独部署。

Cloudflare Workers Builds 使用以下配置：

| 配置项 | 值 |
| --- | --- |
| 根目录 | `/`（仓库根目录） |
| 构建命令 | `pnpm --filter @codex-web/app build` |
| 部署命令 | `pnpm dlx wrangler deploy` |
| 预览命令（启用预览构建时） | `pnpm dlx wrangler preview` |

需要介绍页时，在构建变量中设置 `VITE_ENABLE_STARTUP_PAGE=true`，构建后访问 `/startup`；根路径仍使用现有登录或工作台入口。绑定的正式域名须与 Owner 配置的 App origin 一致，前端声明的 Relay 须与 Owner 配置一致。

本地验证先运行构建命令，再从仓库根目录运行 `pnpm dlx wrangler deploy --dry-run`。Wrangler 由 `pnpm dlx` 临时运行，不要求安装为项目依赖。Cloudflare 构建必须拉取包含 `wrangler.jsonc` 的提交，以免在 workspace 根目录触发应用自动识别。

## 连接与恢复

从 Owner 本机或已认证设备生成一次性 enrollment 链接，在远程浏览器打开以登记或复用设备。每个邀请锚定一个 `(Relay, nodeId)`；浏览器保留多个 Owner profile，彼此不共用设备密钥。已知 profile 可恢复 session；Owner session 失效时可使用 Passkey。30 天 paired token 过期时，已登记设备经受限 recovery-only attach 才能执行 Passkey 认证；成功后替换 token 与 session。设备撤销立即移除相应授权；Relay 重启会断开远程连接，但不清理 Owner 或 Codex Home 数据，客户端之后通过 Owner session 与 cursor 恢复。

配置或排查身份、session 和撤销行为时，以[Owner 远程架构](owner-remote-architecture.md)作为详细契约。

## v1 开发数据切换到 v2

Relay、Owner 与前端须使用一致版本；v2 不保留共享 token、旧 query 邀请、旧 trust 文件修补或浏览器 profile 迁移。先在隔离数据上完成开发验证，再安排一次切换。以下步骤是操作手册，不授权自动停止服务、删除真实数据或修改线上 VM。

1. 保存当前 Caddy 的有效配置，并对照 live config；只更改 Relay 站点，保留同机其他站点。现有 DNS-only 拓扑为 Caddy 公网 80/443 → loopback Relay 8787，保留自动 HTTPS 和 systemd 的开机/失败重启配置。
2. 操作者停止对应 Owner，核对解析后的绝对 `CODEX_DATA_ROOT`。它必须与项目文件目录及 Codex Home 分开。仅明确移除该 Owner 的 `remote-trust.json`、`remote-trust.json.tmp`、`owner.sqlite`、`owner.sqlite-wal`、`owner.sqlite-shm`，再使用新版 `pnpm db:reset`。不可递归清空整个数据根目录；不能让新版自动忽略损坏/旧格式 trust。
3. 上一步会丢失 Project 注册、凭据库、Passkey、设备、session 和控制面事件。项目文件与 Codex Home transcript 保留；不删除 `.credential-encryption-key` 或 runtime 目录，不承诺恢复已删除的凭据库。正常 v2 `pnpm db:reset` 保留节点身份，与本次显式移除旧 trust 的切换不同。
4. 从 Owner 和 Relay 环境移除旧 `RELAY_OWNER_TOKEN` 及旧 Owner 远程环境变量。在 Owner 本机 Connection 页面配置可信 HTTPS App origin 和公开 Relay WSS URL，保存后重启；前端构建使用共享部署配置中的相同 Relay URL。Relay 保持 loopback listener；Caddy 为直连代理时显式配置 `RELAY_TRUSTED_PROXIES=127.0.0.1/32,::1/128`，不默认信任整个私网或 Cloudflare 地址。
5. 切换一致版本后，检查 `/healthz` 的 `protocolVersion: 2`、HTTPS/WSS 和 v1 版本拒绝。IndexedDB v4 会丢弃旧远程 profiles，所有旧浏览器需重新邀请；不提供备用 v1 入口。首次 enrollment 仍依赖可信取得的邀请和可信前端代码，身份锚点不能使恶意前端变可信。
6. 用两个独立 Owner 验证各自邀请、切换、收发、撤销与重连。停止 A 不应影响 B；Relay 重启使邀请失效但不删除 Owner 数据。检查日志不含 token、reference、密文和私钥。

反向代理应自行生成来源头。Caddy `reverse_proxy` 默认以 TCP peer 生成 `X-Forwarded-For`，不接受公网调用者自报的值作为身份；若部署增加代理跳数，重新审查 trusted proxies 和右向左来源解析。来源封禁、来源速率和容量拒绝分别使用 403、429 和 503；不要以重试扩大上限规避拒绝。
