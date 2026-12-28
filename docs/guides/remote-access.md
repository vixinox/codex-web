# 远程访问

远程浏览器经公共 Relay 连接本机 Owner。每个 Owner 实例保留自己的 identity、设备和 session；Project、Thread、transcript 和 Codex runtime 由 Codex 管理。多个 Owner 可共用 Relay 并由节点身份隔离。Owner 对 Owner 方法和设备授权作最终判断；Relay 验证签名身份及接入凭证，再转发端到端加密帧和短期 enrollment reference，不保存 Owner 业务内容。浏览器和 Owner 可以不经 Relay 在同一台机器上通过受限 loopback origin 使用。

## 部署配置

Owner 首次启动默认接入项目内置的 `https://codex.vixinox.com` 与 `wss://relay.vixinox.com/ws`，不要求 `.env`。地址集中在 `packages/protocol/src/deployment.ts`，前端和 Owner 共用。运行 `pnpm server` 后，交互终端会在 Relay 就绪时显示一次性链接与二维码；无交互服务日志不输出登录凭据，可另运行 `pnpm manage enrollment issue`。网络失败保留地址并显示状态，不自动清空或关闭远程。

本机 Settings → Connection 默认锁定地址，首次加载自动测试。点击 Edit 才能修改；每行 Test 检查当前输入，保存前确认新地址和重启影响。自定义值保存到 Codex Home 旁的 `.codex-web/remote-settings.json`，重启生效；显式禁用保留为 `remote: null`，缺文件才使用内置默认。只有经服务端本机 admission 校验的连接可修改或发起服务探测，远程设备只读。

App 检查请求同 origin 的 `/remote-deployment.json`，校验服务标识、协议版本和声明的 Relay；Relay 检查实际 WebSocket v2 challenge，不登记设备。失败用红色提示，允许用户确认后保存暂时不可达的配置。检查成功只表示服务响应符合预期，不代表设备登记或 Owner session 成功。前端构建自动发布 descriptor，旧版部署缺少它会提示未通过检查，需要发布新版前端。

自部署者修改共享默认地址后重新构建前端并运行匹配配置的 Owner。Owner 页面覆盖仅影响该 Owner，不修改已经发布的前端。旧 `CODEX_APP_ORIGIN`、`CODEX_REMOTE_RELAY_URL`、`VITE_RELAY_URL` 均不再读取。App 地址只接受 HTTPS origin。Owner identity 与 trust 保存在 `.codex-web`，Relay 无共享接入 secret。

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

从 Owner 本机或 CLI 生成一次性 enrollment 链接，在远程浏览器打开以登记或复用设备。每个邀请锚定一个 `(Relay, nodeId)`；浏览器保留多个 Owner profile，彼此不共用设备密钥。已知 profile 可恢复 session；session 过期后需重新获取 enrollment 链接。活动中的已授权操作续期 session 和 paired token。设备撤销立即移除相应授权；Relay 重启会断开远程连接，但不清理 Owner 或 Codex Home 数据，客户端之后通过新 session 和 App Server cursor 恢复。

配置或排查身份、session 和撤销行为时，以[Owner 远程架构](../architecture/owner-remote.md)作为详细契约。

## Owner state

当前 Owner state 位于 effective Codex Home 旁的 `.codex-web`。Owner identity 和 trust 文件受版本校验，损坏状态会 fail closed。重新配对设备时由本机或 CLI 签发新 enrollment 链接。此目录与 Codex-owned state 分开，Owner shutdown 不会删除或重置 Codex Home、Project roots 或 transcript。

反向代理应自行生成来源头。Caddy `reverse_proxy` 默认以 TCP peer 生成 `X-Forwarded-For`，不接受公网调用者自报的值作为身份；若部署增加代理跳数，重新审查 trusted proxies 和右向左来源解析。来源封禁、来源速率和容量拒绝分别使用 403、429 和 503；不要以重试扩大上限规避拒绝。
