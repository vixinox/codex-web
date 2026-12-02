# P4 浏览器多 Owner 连接

## 状态、前置与目标

- 状态：**Verified（开发验证完成）**；依赖 P1，联调需要 P2/P3。
- 先读[主规格](../public-relay.md)、根 AGENTS.md、docs/frontend/README.zh-CN.md、docs/api/README.zh-CN.md、docs/testing.md。
- 目标：同一前端安全连接多个独立 Owner；身份绑定邀请区分目标，已有 profile 不被另一个 Owner 或失败邀请覆盖。
- 所有权：App lib/remote、Owner transport 适配、login/entry、settings/connection，以及相关纯逻辑测试。不改聊天 renderer、Transcript/Conversation 状态、Codex runtime 或页面视觉设计。

## 冻结行为与接口

按主规格[协议](../public-relay.md#protocol)和[邀请](../public-relay.md#invitation)实现；签名/URL/context 复用 P1，不在 App 复制密码学和解析逻辑。P3 的 issue/status 提供 nodeId，redeem 提供唯一 `identity`；设置模型严格接受新字段，不用宽松 cast 掩盖契约不一致。

profile 增加 signingPublicKey。主键仍为本地 profile id；邀请查找按规范 relayUrl 与 nodeId，已存签名公钥、ECDH 公钥、epoch 及 ownerId 必须匹配。session 加密 AAD 加 signingPublicKey；不导出 persistent device privateKey。

## 实施与清理

1. IndexedDB 升版为 4，升级事务清空重建旧 connection-profiles，移除 device-key store；不转换旧 token/profile。初始化失败呈现可读错误，不部分接受旧记录。
2. 邀请 parser 从 hash 读 v/ref/node/next，拒绝 query 旧 ref 及混合形式；LoginRoute 和登录屏幕入口检测同步。保留 localhost 进入本机工作台的边界。
3. 同 Relay 新节点创建独立 key/draft；相同节点复用对应最近 paired profile。删掉“同 Relay 最近 profile 就是目标”的假设和测试。兑换去重使用主规格三元 key。
4. socket open 生成本次 UUID；处理 v2 challenge，发送 paired/enrollment attach；已过期的本地可读 token claims 选择 `admission: "reauth"`（Relay 仍是权威校验者）。ready 先验 role、ID、目标节点、OwnerIdentity 签名和已有 pins，再使用设备密钥派生 context。
5. handshake/ok 核对 connectionId；更新 E2EE context/AAD 至 v2，保持串行解密、close 前排空、旧 socket fencing 和序列约束，不引入无界消息队列。
6. 兑换响应只从唯一 identity 对象读取身份，并核对既有 pin/ownerId 后再写 profile/session。恢复 attach 的 Passkey verify 成功响应轮换 paired token，原子更新当前 profile；失败保留旧 token 和 session，不清除已配对 profile。
7. Settings 的 QR、复制、打开链接统一 P1 builder，适配 nodeId。CLI builder 由 P3负责；P5 核对两者同契约。界面不展示公钥、node 摘要、原始 token 或人工 fingerprint 步骤。
8. 版本错误停止自动重连并给协调升级提示；合法过期设备凭证提示新邀请；普通网络错误不清 session、不推断撤销。Test connection 仍不登记设备。

## 验收与自动化

扩展现有 device-key-store/admission/relay-owner-socket 和设置模型的纯逻辑测试；不新增 React DOM/Playwright/截图测试：

- 同 relay A→B 创建两条独立连接和不同设备私钥；A 再次登录复用 A，旧 B 不变。
- A 节点但 signature/pin/epoch/ownerId 错误必须失败，不能转建新 profile；非法 ready connectionId 不触发设备密钥协商。
- 新邀请失败清 draft；已有邀请失败保留 session/profile；重复兑换正确按目标去重。
- fragment builder/parser 与 P1 一致；旧 query、重复字段、任意 next、缺 node、Relay 注入失败；登录入口准确处理 fragment。
- 身份字段进入 session AAD，替换签名公钥无法解密原 session；旧 DB 升级不会复用 v1 凭证。过期 token 只能进入恢复流程；Passkey 成功才替换 token，失败保留原 profile 状态。
- 正常连接、消息排空、旧 socket 迟到事件、可信撤销、session 过期、版本停止重连保持边界。

命令：`pnpm --filter @codex-web/app exec vitest run src/lib/remote/device-key-store.test.ts src/lib/remote/admission.test.ts src/lib/remote/relay-owner-socket.test.ts`，补充触及设置/登录纯逻辑测试；阶段完成 `pnpm test:frontend`、`pnpm typecheck` 和触及 TS/TSX 的 Oxfmt 检查。

## 手工回归与完成

开发期手工浏览器回归必须检查邀请 hash 解析/路由、设置页二维码和新旧 profile 处理；优先复用 5173/3000 服务。没有适用服务时按仓库规则向用户报告 `pnpm dev`、`pnpm server` 及验证用 Relay 配置，不擅自重启旧进程。P5 安排两 Owner 的完整公网后验收，它不替代本任务的纯逻辑及页面回归。

局部可以选择函数/文件拆分，不改变冻结身份匹配和 draft 清理规则，不扩展任意 Relay 配置 UI。完成记录实际验证与必要的未完成用户验收，不能用 UI 可点击代替身份隔离测试。

开发期验收记录：Chrome 在隔离 loopback 5174 使用真实双 OwnerConnector 完成 A/B enrollment、profile 独立及 A 重登复用；失败邀请保留旧 session、设置二维码生成/取消、A 下线后 B 恢复通过。离线重试由 controller 统一管理，hook 不另开重试循环。复制按钮已操作，OS 剪贴板内容未通过工具读取验证；共享 URL builder/parser 测试通过。未改变本机 5173 授权边界。完整记录见 [P5](p5-integration.md#smoke)。
