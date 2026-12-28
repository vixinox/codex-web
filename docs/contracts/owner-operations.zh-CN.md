# Owner 运维契约

本文定义 Owner 远程配置、设备管理、独立终端和本机 CLI 操作。认证 admission 与设备信任见[认证契约](owner-authentication.zh-CN.md)；事件及 Conversation 方法见[Conversation 契约](owner-conversation.zh-CN.md)。

## 远程配置与设备管理

`owner.remote.configuration.read` 返回 `{ saved, active, restartRequired }`，其中 `saved` 和 `active` 各为 `{ appOrigin, relayUrl } | null`。`owner.remote.configuration.write` 接受 `{ configuration: { appOrigin, relayUrl } | null }` 并返回同型状态；仅已验证的本机 admission 可写，远程调用拒绝。HTTPS origin 和 WSS URL 由 Owner 校验并保存到 Codex Home 旁的 `.codex-web/remote-settings.json`，重启生效；不自动改写前端部署或重启 Owner。

缺少远程设置文件时 `saved` 使用前后端共享默认部署；显式保存 `null` 为禁用。`owner.remote.configuration.test` 仅限本机 admission，接受 `{ target: 'app' | 'relay', url }`，返回 `{ target, url, status: 'healthy' | 'unavailable', message, relayUrl? }`。App 检查有限大小的 `/remote-deployment.json` 服务声明，Relay 检查有效 v2 WebSocket challenge；均限时五秒、不创建授权、不改变配置。前端将 App 声明的 Relay 与输入的 Relay 比较，配套不一致时提示。

已认证管理方法覆盖设备列表、单设备/全部设备撤销、生成/查询/取消 enrollment invitation。`owner.security.status` 返回 `devices` 与 `currentDeviceId`；`owner.enrollment.issue/status` 使用受信任的 deployment origin 构造链接。全部撤销只清理远程设备及关联 session，保留 Owner identity 与 trust epoch。邀请只能由 Owner 本机或管理 CLI 签发。

Relay 资源上限、可信代理和来源封禁在 Relay 部署配置中设置。已验证且目标存在的 Owner forward 超额只关闭被寻址 client；client 入站超额关闭该 client。消息/字节预算耗尽使用 `1013 / relay_busy`，socket 输出积压使用 `4002 / slow_consumer`。Owner 控制消息违规或 Owner socket 故障仍可结束节点；关闭与路由清理幂等，原始安全关闭原因传递给受影响 peer，不被 `peer_disconnected` 覆盖。Relay 只记录限额类别、容量数值与安全连接标识，Owner connector 只记录已知公共关闭原因和原生关闭码。

## Independent terminal

`terminal.open({ threadId, projectId?, pageToken, cols?, rows? })` 在 Thread 授权目录启动服务端选择的交互 shell，返回 `{ terminalId, threadId, status, token }`。Owner 使用 App Server 独立 `command/exec` PTY，不创建 Turn，不进入 Conversation event buffer。后续 `terminal.input`（deltaBase64）、`terminal.resize`（cols/rows）、`terminal.close` 与 `terminal.subscribe`（after 序号）均要求 terminalId/token/pageToken，并绑定当前 Owner/device。可执行文件、环境和 cwd 不接受浏览器覆盖。

订阅使用专用 `terminal.output` / `terminal.exit` 类型与严格递增 sequence；字节以 base64 传输。单页最多 8 个、Owner 最多 32 个；单次输入/输出块最多 16 KiB、重连缓存 256 KiB、发送队列 1 MiB，超限明确终止。页面仅在内存保存凭据和屏幕状态；短断连宽限 15 秒，刷新不恢复。退出 Owner、撤销设备、删除 Thread、显式终止或 runtime 关闭均清理对应终端。

## 本机管理 CLI

CLI 只通过本机 IPC 连接正在运行的 Owner。未运行时提示先执行 `pnpm server`，不会启动临时 runtime 或连接 Relay。仅就绪探测可在五秒内重试；变更请求不自动重试。

支持 `pnpm manage devices list`、`pnpm manage enrollment issue`、`pnpm manage devices revoke <device-id>`、`pnpm manage devices revoke-all`。enrollment issue 显示为“生成登录链接”；不提供 CLI/IPC enrollment cancel。撤销要求交互确认。链接由 Owner 持有，CLI 退出不取消；五分钟过期，生成新链接替换旧链接，Web 仍可取消当前链接。不再提供 auth status、auth sessions revoke-all、enrollment recover、trust reset 或对应 IPC 别名。
