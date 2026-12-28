# Owner 认证与设备契约

本文定义 Owner WebSocket admission、设备 enrollment、remote session 与 Relay identity 边界。完整安全模型见[Owner 远程架构](../architecture/owner-remote.md)；远程配置与管理命令见[运维契约](owner-operations.zh-CN.md)。

## Owner WebSocket admission

Owner 控制使用经过认证的 Owner WebSocket protocol。所有 workspace、Project、Thread、Turn、事件和 Owner 管理方法都在 Owner Gateway 内执行，并按各领域接口返回浏览器；已认证 Owner 的业务内容不经过保密性投影。

远程 admission 使用 Owner 本机签发的一次性 enrollment、paired session 和设备绑定 proof：

1. **一次性链接登录（enrollment）**：消费短期、单次 invitation，验证浏览器设备公钥；首次登记设备，已登记公钥复用 deviceId，为本次登录创建 session。
2. **已知设备重新连接**：有效 paired Relay token 和设备私钥建立正常连接；Owner session 过期后需从 Owner 本机或 CLI 获取新 enrollment invitation。

在所有远程设备丢失时，Owner 本机或 CLI 生成新的 enrollment invitation；不提供远程 recovery code admission。

已配对设备在有效 session 内继续使用；新登录需要 enrollment。所有已认证方法必须绑定 Owner、device、trust epoch 和当前 session。Relay paired token 仅用于节点路由 admission，不替代 Owner session 或设备授权。

## Enrollment invitation

设备邀请只能由 Owner 本机入口或管理 CLI 生成。它必须具备以下行为：

- 随机、短时、单次消费、可取消；
- 消费时绑定经过 E2EE 持有证明的浏览器设备公钥，不接受自报 deviceId；
- 成功消费后登记或复用 remote device 并签发 session；失败清理本次授权，不撤销已有设备或其其他 session；
- 替换、过期、取消、重放、Owner/Relay 重启和设备撤销后失效；
- 不把 Relay URL、Owner code、fingerprint、session token、私钥或其他长期凭据放进用户可读 payload。

邀请 URL/QR 是 deep link 的传输形式，不是普通登录表单字段。Relay 只根据短期 reference 路由到在线 Owner，Owner 才验证 invitation、设备公钥、trust epoch 和权限。

Owner code、普通 `remote.loginQr` management request 和 fingerprint 人工确认不属于当前登录契约。协议内部可以保留节点路由和 Owner public key 绑定，但不能把它们重新暴露为远程登录输入。

## Connection profile 与 remote session

浏览器成功加入后保存 connection profile。profile 至少需要支持 `relayUrl`、`nodeId`、`deviceId`、配对 client token、trust epoch 和 Owner identity 绑定；邀请按 `(relayUrl, nodeId)` 选择 profile。具体秘密值必须进入浏览器受保护存储，不进入普通 UI DTO。不同 Owner 使用独立设备密钥和 profile。

session token 只返回一次，Owner 只保存 token 哈希。有效用户操作将 30 天 idle TTL 向后续期；heartbeat 和重连本身不续期，也没有 absolute TTL。设备撤销或 trust epoch 变化会使 session 失效。配对 Relay token 在有授权的 session 操作中按需轮换。连接测试只能报告 Relay、Owner、E2EE、设备授权和 session 状态，不能改变授权状态。

`owner.enrollment.redeem` 返回 `{ ownerId, deviceId, clientToken, sessionToken, expiresAt, identity }`；`identity` 是 wire 上唯一的 Owner 身份对象，不重复返回可派生的 `nodeId`、`ownerPublicKey`、`trustEpoch`。

## Local admission

本机 Owner WebSocket 只接受通过 loopback peer、精确本地 Host 和 `http://localhost:5173` / `http://127.0.0.1:5173` Origin 检查的连接。服务端为每条通过检查的连接创建短期内存 Owner admission；它不签发 bearer、不写入 session 表，连接关闭即失效。业务方法仍按 Owner 上下文授权。远程 App origin 和 forwarded headers 不扩大本机授权边界。

## Relay identity 与内容边界

Relay v2 使用 Owner 本地持有的 ECDSA P-256 身份签署 challenge proof 与 paired token。Relay 不需要 Owner/Relay 共享 admission secret；它验证节点身份、设备 token 和路由字段，但 Owner 仍独占设备授权、session 及业务方法。Relay challenge 有效期为 10 秒。Owner 根据 challenge 到期时间与本机接收时间估算 Relay 时钟，将 enrollment reference 和 paired token 的到期时间换算到 Relay 时钟；传输延迟只会保守缩短有效期，避免触发 Relay 对 invitation 的 5 分钟和 paired token 的 30 天时长上限。Owner 自身仍独立按本机到期时间校验邀请和 session。

已认证 Owner 可接收业务正文、宿主路径、命令、diff、工具输出和 Interaction 结果；服务端不按内容特征脱敏、替换路径或静默截断。凭据库、私钥和服务端密钥不新增读取入口，认证授权、受控目录检查与资源容量限制继续有效。已认证业务方法使用 Owner 专用错误 DTO，包含稳定 `code`、`retryable`、可选 `params`，以及原始 `message?: string`、`details?: string`。仅提取显式 Error/cause 的消息及字符串详情，不返回 stack、请求对象或凭据对象；Owner 详细错误不自动进入日志。

未知 runtime 通知不建立任意 raw extension 外发通道。Conversation adapter 明确映射或产生诊断，workspace 事件按实际消费者路由。Owner、Relay 和 IPC 的协议版本不属于应用契约。
