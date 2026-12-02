# P5 集成、文档与切换交付

## 状态、前置与目标

- 状态：**Verified（开发验证完成）**；P1–P4、全量质量检查、真实 Bun/Node wire smoke、Caddy → Relay 来源链和隔离双 Owner 浏览器回归通过。正式公网用户后验收待进行。
- 先读[主规格](../public-relay.md)、所有 P1–P4 任务包、根指引和 docs/testing.md。
- 目标：证明多个独立 Owner 安全共用 Relay；清点已替换路径；主题文档与实现一致；提供明确的单实例切换和用户后验收步骤。
- 本任务不默认授权公网部署、停止用户服务、删真实数据或创建提交；不将工作包的文档完成状态当成实现验证完成。

## 集成归属与必需验证

验证共享入口，避免为每个场景启动完整 Codex runtime：

1. 使用两套独立临时 trust root 与身份、真实编码的 frames 和最小 Owner 方法 fixture，验证 A/B 同时注册、分别邀请及 session 绑定；A 不能伪造 B 或把客户端帧送到 B。
2. 使用实际 Bun Relay 运行时与 Node WebSocket/crypto 做互操作 smoke，证明 P1 向量及 ECDSA 签名格式、requestIP、payload/backpressure 适配、正常/错误握手在真实边界成立。已在本机实际可用的 Bun 1.4.4 上完成 Node Owner challenge attach、paired token attach、opaque forwarding、伪造 proof 与 v1 拒绝验证；没有把推荐版本号作为未执行测试的替代。复用适用实例；若需临时测试进程，结束时只清理自己启动的进程，数据用临时目录。
3. 覆盖 socket 关闭/重连替换、异步验证竞态、版本拒绝、跨连接密文重放和邀请单次兑换。大多数边界保留合成测试，真实 smoke 不复制全部测试矩阵。
4. 来源解析纯测之外检查 loopback Caddy 覆写/生成 XFF 后 Relay 得到真实来源；不能直接把客户端自报 XFF 当成功。部署样例明确 DNS-only、不默认信任 Cloudflare 或整个私网。
5. 浏览器实际使用共享 helper，完成 P4 页面回归及 crypto 能力确认。不得把 Node 测试宣称为 Safari/浏览器实际测试。

任何新增 smoke 脚本须实际可执行、失败非零、清理自己资源并有明确命令；不要加入空 integration 命令、真实凭据或生产域名依赖到全量单测。Bun 不存在时报告安装前置，不能把跳过当作互操作通过。

## 旧路径与主题文档核对

主规格[替换边界](../public-relay.md#replacement)是清单权威。相关模块在 P1–P4 已同步删除旧逻辑；本任务核对实际剩余，不新造通用 cleanup 工程。

- 搜索源码时排除 .data/**、docs/vendor/**；核对 RELAY_OWNER_TOKEN/remoteRelayOwnerToken、HMAC admission、ownerCode/冲突、旧 trust 修补、query ref、旧 profile 接受逻辑。安全拒绝旧格式的测试和明确历史基线说明不是误删目标。
- 更新 root README/.env.example、docs/remote-access.md、docs/owner-remote-architecture.md、docs/api/README.zh-CN.md、docs/frontend/README.zh-CN.md 以及真实冲突的 root/Server 指引。所有现行文档明确每个 Owner 实例与公共 Relay 不同边界。
- docs/architecture.md 只更新系统图/职责发生变化的事实；不复制本规格或新增根架构文档。
- 将 Relay 新配置、可信代理、封禁、日志、限额与超限行为写入远程部署主题。环境文件示例不含实际 secret，前端只配置公开 URL。
- 标明 first enrollment 仍依赖用户可信取得的链接与前端代码；Relay 身份锚点不使恶意前端脚本变可信。

## 切换手册与数据边界

交付操作步骤，按主规格明确：

- 相同发布版本的 Relay、Owner、前端协调切换，关闭旧协议，不新增双入口。修改 Caddy 前保存有效配置，保留其他站点；对比磁盘配置与 live config，防止覆盖独立应用。
- 当前 Azure 拓扑为 Caddy 公网 80/443→loopback Relay 8787，systemd 开机和失败重启；清除环境中的旧 secret，显式 trusted proxies loopback，保留 TLS 自动续期。
- 真实数据重置由操作者停止对应 Owner 后执行；先验证绝对 CODEX_DATA_ROOT，仅移除 remote-trust.json/.tmp 和 owner.sqlite/-wal/-shm，再运行新版 pnpm db:reset。明确现有 db:reset 自己不会移除旧身份文件。
- 说明 reset 丢失控制面注册、凭据、Passkey、设备/session/事件；不删除项目文件、Codex Home、credential encryption key 或 runtime 数据。没有自动递归删除数据根目录的命令。
- IndexedDB v4 丢弃旧远程 profile，重新邀请；不要宣传无损迁移。保留新 v2 identity 的普通 db:reset 行为与首次切换的显式 reset 区分。
- 验证 health protocolVersion=2、HTTPS/WSS、拒绝旧版本和日志无 secret；不要靠 Git 回滚或恢复已删兼容分支完成切换。

## 最终开发检查

记录命令、退出码、实际范围和失败，不引用历史测试数量作为成功依据：

```text
pnpm test:protocol
pnpm test:relay
pnpm test:server
pnpm test:frontend
pnpm typecheck
pnpm exec oxfmt --check <实际触及文件>
pnpm lint:architecture
pnpm quality:check
```

quality:check 成功包含最终 lint/typecheck/全量 pnpm test，可引用而不无理由重跑。另记录真实 Node/Bun smoke 和开发期手工浏览器回归。环境耗时基线不同只报告未建立耗时验收，不自动 calibrate；底层失败必须解决，不能归入用户后验收。未获授权不提交/stage；获授权提交再按根指引 lint:staged。

## 实施后用户验收（非开发阻塞）

条件：用户已部署一致版本，在两台机器分别运行 Owner（各自使用 3000、独立数据根），前端和 Relay 为同一正式 HTTPS/WSS 地址。无需为了验收改动本机授权端口边界。步骤与预期：

1. A/B 分别生成邀请，同一浏览器分别登记，连接列表有两项，设备私钥不互用。
2. A/B 分别收发消息并切换，看到各自项目与会话；停止 A，B 仍可用。
3. A 重新邀请复用其设备；撤销 A 的设备只影响 A，无法重新使用旧 session。B session 正常。
4. 断线恢复不重发可能执行过的 mutation；邀请过期/重复和版本不匹配给可理解提示，无手工公钥/指纹步骤。
5. 检查 Relay 重启后的连接恢复与邀请失效，health 不暴露节点列表。

部署或用户操作未完成时单列“用户后验收待进行”，不因此阻塞已通过的开发验证；若开发期浏览器回归、协议或安全检查没通过，则不能标 Verified。

## 完成条件

主规格与任务包反映实际接口、测试、偏差和状态；所有开发检查通过才标主规格 **Verified**，用户后验收独立列出。新增接口或设计冲突先修订主规格，不能借集成任务悄悄增加注册、计费、多实例或兼容层。最后给后续部署者可执行步骤和待用户操作，不在此任务擅自上线。

<a id="smoke"></a>

## 已执行的开发验收与复验入口

2026-12-02（Asia/Shanghai）：`pnpm quality:check` 退出 0，含 lint/typecheck/全量 test；Protocol 34、Relay 20、Server 223、App 310、工具 21 项通过，耗时基线未触发限制。`pnpm lint:architecture`、全部触及 TS/TSX Oxfmt 检查退出 0。新增 Server 集成测试用两个临时 trust roots 和实际加密 Owner runtime 验证邀请单次、独立设备密钥、identity-only redeem、session 归属及撤销隔离。

复验 wire smoke：先运行 `pnpm --filter @codex-web/relay dev`，再运行：

```text
pnpm --filter @codex-web/server exec tsx scripts/public-relay-wire-smoke.ts
```

脚本只接受 loopback Relay，创建独立临时身份，失败非零并清理自己的 socket/目录。验证两 Owner、opaque 转发、跨节点拒绝、伪造 proof 拒绝、旧版本拒绝及 Owner 下线隔离。可通过 `SMOKE_RELAY_URL=ws://127.0.0.1:8788/ws` 指向临时 Caddy；它不是全量单测的外部依赖。

手工浏览器 fixture：

```text
pnpm --filter @codex-web/server exec tsx scripts/public-relay-smoke.ts
```

仅创建临时 trust 与内存授权，使用真实 OwnerConnector，输出 A/B invitation；不启动 Codex，也不读用户数据库。提供 `invite a|b`、`revoke a|b`、`stop a|b`、`status`、`quit` 命令。默认 App 为 `http://localhost:5174`，Relay 为 loopback 8787，可通过 `SMOKE_APP_ORIGIN`、`SMOKE_RELAY_URL` 改为隔离 loopback 地址。Vite 测试命令为 `pnpm --filter @codex-web/app exec vite --host 127.0.0.1 --port 5174 --strictPort`，自定义开发部署需在共享 deployment 配置中使用相同的公开 Relay URL（旧环境变量已移除）；5174 专供隔离远程路径回归，不能加入本机 admission allowlist。退出时只停止本轮启动的服务。

已手工通过：Chrome WebCrypto/IndexedDB 实际 enrollment、A/B 独立 profile、A 重登复用、失败邀请保留已有 session、设置二维码生成/取消、A 下线后 B 恢复及设备状态读取。另发现并修复 hook 绕过 controller 重试上限的循环，controller 测试确认耗尽后 60 秒无额外 socket。复制按钮已操作，但工具剪贴板读取为空，OS 剪贴板内容未完成直接确认；URL 编码由共享 builder/parser 测试覆盖。

实际 Caddy 2.11.9 仅绑定 127.0.0.1:8788，反代 Bun 1.4.4 Relay。Relay 显式信任 127.0.0.1/32 并封禁合成 203.0.113.99/32：直连伪造 XFF 返回 403，相同请求经 Caddy 收到 v2 challenge；真实双 Owner 和 Chrome enrollment 也经该代理通过。没有修改生产 Caddy 站点或验证公网 TLS。Fetch Headers 合并重复头，原始重复行不具备应用层可靠检测能力，边缘必须覆盖自报来源头。

用户后验收：正式 HTTPS/WSS、两台实际 Owner、Codex 业务收发、Safari 及真实系统 Passkey 尚未执行；这些不被本地临时 fixture 的成功替代。生产部署及真实数据切换仍需单独授权。
