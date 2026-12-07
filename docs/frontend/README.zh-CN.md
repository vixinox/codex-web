# 前端边界与数据流

本文定义浏览器入口、connection profile、Conversation 消费和 UI-facing 状态的边界。系统全景见[系统架构](../architecture.md)，认证契约见[Owner 远程架构](../owner-remote-architecture.md)。

## 登录入口

前端按 origin 和设备状态选择本地直连或远程连接，不在一个页面里混合认证模式：

- **本机 localhost / 127.0.0.1**：直接连接本机 Owner Gateway；服务端来源校验才是授权依据，浏览器检测仅用于选择入口；
- **远程 App origin**：只展示浏览器本地保存的远程 connection profiles；
- **一次性登录 deep link**：现有登录页自动处理短期、单次 invitation，首次登记浏览器，重复登录复用设备身份；
- **无本地连接记录的远程环境**：不展示 Owner code、fingerprint、普通登录 QR 或手工候选登录表单，只提示打开设备邀请。

Relay profile 以 `(relayUrl, nodeId)` 定位；同一浏览器可保存多个 Owner 的独立设备密钥和 session。邀请携带节点锚点，最近连接时间只用于同一节点存在重复记录时选择，不用于跨 Owner 猜测目标。

Relay URL 对标准部署来自受信任的应用 profile。自定义 Relay 只在“添加连接”或高级设置中配置，不能成为普通登录页上要求用户理解的认证字段。

## Startup 介绍页

`VITE_ENABLE_STARTUP_PAGE=true` 仅启用独立的 `/startup` 介绍与安装页，不改变根路径的本机工作台或远程连接/登录分流。页面的“进入 Codex Web”按钮回到根路径，复用现有入口选择；登录与 enrollment deep link 不经过介绍页。

启动指引以克隆安装、启动后端、打开终端邀请和界面添加 API Key 为主线，不要求复制 `.env` 或手动初始化数据库。“后续步骤”位于快速开始步骤下方，左对齐保留本机访问与自定义部署的文档链接，不展示额外描述。工作区预览使用示例数据，只保留对话详情阅读交互；侧栏静态展示，Composer 禁用，不初始化 Owner 连接。启动页不展示添加到主屏幕卡片。

## Connection profile

浏览器成功加入 Owner 后保存一个本地 connection profile，并将它呈现为类似连接管理器的列表。列表只展示用户可理解的信息：连接名称、最近连接时间、在线/离线状态、session 状态和操作入口。

登录入口沿用 startup 的左对齐、分节指引布局，复用 shadcn 组件。已登记连接始终显示独立的“使用 Passkey 登录”按钮；本地会话记录尚未到期时，同时提供“进入工作台”，其可见性不代表服务端已确认会话有效。

“进入工作台”使用已登记设备密钥和加密 session 尝试恢复；需要重新认证时保留连接，提示用户点击 Passkey，不自动弹出验证。“使用 Passkey 登录”不携带旧 session，明确发起远程 Passkey 验证，身份匹配后保存新 session。30 天 paired token 过期时，客户端用本地设备私钥发起受限 `reauth` attach；Owner 验证设备 E2EE 持有证明后只允许 Passkey options/verify。成功后同一 profile 保存新 token 和 session；失败保留已有 profile。被撤销设备不能通过 Passkey 恢复。没有可用设备私钥时，使用已登录设备、Owner 本机或 CLI 签发的新登录链接，复用原设备身份。连接失败保留可读错误和 `Test connection`，不显示内部 Owner code 或 fingerprint。

登录页直接展示获取及打开一次性登录链接的编号指引、终端命令和链接有效期说明，并说明首次登记后才能使用 Passkey 重新登录；已有连接时，指引显示在连接列表下方，不再折叠。

`Test connection` 只执行 Relay 可达、Owner 在线、E2EE handshake、设备授权和 session 状态检查，不登记设备、不替代 Passkey、不批准新设备。

Passkey 参数由浏览器原生 `PublicKeyCredential.parseRequestOptionsFromJSON` / `parseCreationOptionsFromJSON` 解码，使用该功能的浏览器须支持这两个 API。

## 一次性登录链接

一次性登录链接可由 Owner 本机、CLI 或已认证设备生成，原 /app/enroll 地址直接渲染既有 LoginScreen，不提供独立 enrollment 页面；加载、失败和重试都在登录页展示。链接只在远程 App origin 消费；localhost 收到旧链接时进入本机工作台，不兑换远程 grant。浏览器按邀请中的 `(relayUrl, nodeId)` 选择已配对 profile；保留匹配节点的设备密钥与 Owner identity pin，无匹配记录才生成独立密钥。Owner 根据 E2EE 公钥登记或复用设备，返回配对凭据和新 session。既有重复 profile 不自动删除。

新浏览器登录指引提供当前 App origin 的扫码、二维码图片选择和登录链接输入入口，覆盖独立 PWA 中无法编辑地址栏的场景。摄像头扫描与图片解码在浏览器本地完成；三种方式只接受 `parseEnrollmentUrl` 校验通过的完整同站点 v2 enrollment URL，再经站内路由复用 `/app/enroll` 兑换。扫码不增加其他认证载体，不上传或保存图片；关闭、后台隐藏和卸载均停止摄像头与未完成识别。

链接页面展示“正在登录”及成功/失败状态，不要求用户阅读 fingerprint、填写 Owner code 或理解 Relay 路由。已保存的 nodeId、Owner public key 或 trust epoch 不匹配时失败关闭，不静默生成新身份；失败保留旧 profile/session，只删除本次新 draft。链接过期、取消、重复使用或 Owner 离线时提示重新获取链接。已移除设备须有新的 Owner 链接才能重新登记，更新原 profile。

Relay adapter 串行解密已收到的加密帧。原生 socket close 到达时，Owner runtime 先等待该 socket 的已收消息交付，再处理关闭；避免成功登录响应被正常的 paired 收尾抢先判为失败。解密失败后不交付排队的后续消息，旧 socket 的延迟消息/关闭不得影响替代连接。

Relay 转发的明文 `connection.close` 只用于结束路由，前端不将其作为可信关闭原因或非法加密记录；只有 E2EE 关闭消息可传递认证原因，原生 socket 关闭仍须等待已收到的加密响应处理完成。

已登记设备可以从管理面生成登录链接。生成链接需要当前有效的已配对 session；如果 remote Passkey 已配置，还需要一次 step-up。首次消费登记设备，重复登录不增加设备条目。

## Connection 设置页面

Settings → Connection 提供远程目标配置、远程 Passkey、登录链接和设备管理。App origin / Relay URL 由 Owner 持久化；本机默认锁定，Edit 后可修改，逐项 Test 并弹窗确认保存或禁用；首次进入自动测试，失败红色提示。远程设备只读当前生效值。保存与生效值分开，变更提示重启 Owner；页面不重建前端 bundle、不自动重启或迁移 Passkey。前端和 Owner 使用共享默认部署地址；本机自定义地址须与目标前端声明的 Relay 匹配。

本机用户可通过生成登录链接打开远程设置完成 Passkey 配置。其余管理能力为生成登录链接、设备列表/当前设备标记、移除设备和危险区的移除所有远程设备。前端功能位于 app/settings/connection，页面/client/model 采用 connection-* 命名；路由仍为 /app/settings/connection。不提供独立的批量 session 撤销或 trust reset。对话事件以类型化 Conversation change 进入前端状态，未知 runtime 事件由 adapter 给出诊断，不建立任意 raw extension 外发通道。页面不展示私钥、session token、Owner public key 原文、Owner code 或 fingerprint 字符串。

Owner event envelope 由 `@codex-web/protocol/owner` 共享 parser 校验，应用协议不维护版本号。线程详情由 `threads.read` 的 Conversation snapshot 初始化，从同一响应的 watermark 订阅类型化 `conversation.change`，用共享 reducer 更新后再投影给 renderer。无需重建 Codex 通知；游标失效时重新读取，不能在已物化内容上重复追加历史增量。

短暂 Owner 断线不卸载已认证工作台，也不销毁 Thread session registry、Composer 草稿或本地 Queue；连接不可用期间暂停业务交互，显示重连状态与最终失败后的重试入口。连接恢复后重新同步订阅，旧订阅的回调不能修改新状态。认证撤销或切换 connection profile 仍结束原工作台生命周期。Owner 连接与认证握手共同限时 30 秒；页面回到前台、online 和 pageshow 会合并检查连接，五秒无响应时替换半断开的传输，健康连接保持原位。普通网络错误保留关闭码、原因和 clean 状态，但只有可信加密关闭记录可认定设备撤销。

Composer 偏好按 Owner、项目和 Thread/New Chat scope 隔离。Conversation 提供线程当前 model/effort，能力目录提供每个模型支持的 effort；目录未到达时不把线程配置标记为已应用。用户明确选择的 model/effort 分字段持久化并优先于延迟线程快照，未手动覆盖的字段继续跟随线程设置。Turn 接受回调不能用提交时的偏好覆盖请求期间的新选择，Queue 提交也不能改写当前草稿偏好；结果不确定的 Turn mutation 不自动重发。

上下文用量来自线程 `tokenUsage`，缺失表示未知，不补零；百分比分母优先采用线程报告的容量，其次使用显式运行时配置，没有可信容量时不展示百分比。能力目录读取失败提供错误与重试；Owner 传输失败不能推断 Codex 进程已停止。

## 断线与恢复

已认证工作台在 transport 中断时保留 transcript、草稿、模型选择与 Queue；阅读、复制、滚动和草稿编辑继续可用。服务端操作（发送、停止、压缩、Steer、审批、终端输入及管理写入）在断线期间不可用，Composer controller 也校验可用性。短暂恢复先静默，连续中断三秒后显示非阻塞提示，重试次数变化不重置宽限；重试耗尽立即显示故障与手动重试。认证失效、撤销和协议不匹配继续使用原终止流程。

连接恢复不立即解锁当前线程操作：同步状态绑定连接 epoch，读取快照并接收该订阅的 `events.synced` 后才允许提交与 Queue 自动发送。结果不确定的 mutation 不自动重放。模型没有正文或长时间思考不作为断线信号；连接检查和超时仍以 transport / Owner 响应为依据。

## 本地数据边界

Workspace 事件由 `ownerWorkspace.subscribeToEvents` 统一校验和解包 `{ cursor, event }`，再按 `codex.*` 类型通知消费者；Composer 仅在 `skills/changed` 时重读技能列表，不因普通对话增量重复请求。`events.reset` 会刷新消费数据并从最新位置重建订阅。

线程详情遵循 Conversation snapshot/change → 共享 reducer → presentation model → renderer。connection profile 和设备密钥只进入浏览器安全存储；session bearer 使用不可导出的 AES-GCM key 加密保存。已认证业务状态可保留原始正文与路径；正文中出现凭据样式文本不触发内容过滤。认证凭据、设备私钥和 session token 仍只进入专用受保护存储；日志、URL 和普通遥测不因此增加业务内容或凭据。

可信 E2EE device_revoked 关闭必须保留撤销原因、停止自动/手工重连，只清理当前 profile session 并回到登录。普通网络失败不认定撤销成功；session 过期和本地存储损坏继续按既有认证流程处理。所有远程设备丢失时，页面提示通过 Owner 本机或 CLI 生成新的登录链接。

## Owner 内容与接口边界

Conversation → presentation → renderer 保留，展示模型重构另开任务。展示转换不再清空秘密问答答案；输入控件的 isSecret 行为保留。Skills 使用稳定 name/path，前端不保存临时授权 handle；发送时服务端重新校验当前 cwd 目录。Skills scope 直接使用 user/repo/system/admin，不保留 project→repo 兼容转换。

Owner 详细错误保持本地化操作提示，同时按文本显示原始 message/details；不解释 HTML，也不自动记录到遥测。浏览器收到的 frame、Conversation snapshot/change 和 cursor 仍执行结构检查。

## 开发场景工作台

Vite 开发入口 `/__dev/ui` 使用合成 Conversation 数据并复用正式 reducer、展示投影和聊天 renderer。它共用 ThemeProvider、纯 WorkspaceLayout 与 Sidebar 基础组件，控制侧栏替换业务导航；不初始化 Owner 认证、runtime 或正式草稿存储。仅面向桌面，生产构建不包含入口与场景。主题选择共用正式偏好存储，回放、草稿和侧栏宽度保存在内存。

## 右侧终端

ThreadHeader 最右侧按钮展开终端侧栏，桌面复用 SidebarResizeHandle 的反向拖拽与键盘调整，默认 420px、范围 320–720px，优先保留聊天区域；窄屏使用 Sheet。空面板只有 Terminal 选项。面板宽度保存在本地，shell 身份与 xterm 屏幕只属于当前浏览器页面的 Thread 会话，隐藏和切换 Thread 保留，刷新不恢复。

终端在 App Server 独立 PTY 上运行，经认证 Owner 方法和专用字节流读写，与模型 Turn 分开。xterm 与 FitAddon 按需加载，终端语义色、ANSI 色随主题更新，尺寸与主题变更不创建新 shell。短断连仅在同页内存 token 下恢复，写入结果不确定时不重放输入。退出 Owner 会清空页面会话与显示资源；服务端负责设备撤销、Thread 删除和 runtime 关闭后的进程清理。

## 消息数学公式

消息 Markdown 沿用 `react-markdown`，由 `remark-math` 解析、`rehype-katex` 排版。支持 `$…$`、`$$…$$`、`\(…\)` 和 `\[…\]`；反斜杠定界符在 Markdown 转义处理前规范化，代码区域与转义文本保持原文，常见未配对货币金额不当作公式。流式分块等待公式闭合，忽略公式内部的 Markdown 标记；回复结束仍未闭合时保留源码，不补造公式。非法或不支持的 TeX 在消息内降级，不使会话渲染失败。

KaTeX 的 CSS 与字体随前端依赖打包，长块级公式在消息内横向滚动；不加载第三方公式 CDN。数学渲染禁用可信 HTML/外部资源命令，并限制宏展开与尺寸。可在开发场景 `math-markdown` 核对输出与窄列布局。

## UI 主题

内置主题采用开发期颜色生成，浏览器只消费静态语义色表；输入、生成策略、检查命令与验收边界见 [UI 主题生成](theme-generation.md)。

## Composer Queue 与 Steer

运行中发送默认进入当前线程单条内存 Queue，保存完整草稿、skills、代码卡片和发送配置；新输入不覆盖已有 Queue。手动 compact 请求受理前后均视为运行中；在 Turn/item 事件到达前先将 Queue 保持为待绑定，识别 `contextCompaction` 所属 Turn 后绑定，等待整个 Turn 结束才自动发送。压缩 item 完成不代表 Turn 完成，压缩期间不可 Steer。Queue 经 `ComposerInput.leadingContent` 展示，与新对话 ProjectPicker 互斥。Edit 仅在草稿为空时恢复内容，Delete 删除，Steer 向可 steer 的绑定 active Turn 追加输入。

仅当前线程已同步、无活动或待处理 Interaction，且绑定 Turn 正常完成后自动调用一次 `turn.start`。Queue 保留并发/投递锁，但不展示独立 sending 阶段；成功复用普通发送的 pending transcript，失败经 Composer 显示并保留消息。失败、停止和提交异常保留并暂停，Edit 取回重发；结果不确定不自动重试。切换线程保留但不后台调度；刷新、关闭或退出 Owner 清空。

有效邀请展示期间每三秒查询状态；页面隐藏暂停、恢复可见立即查询，卸载清理 timer/listener。消费成功收起二维码并刷新列表；邀请结束时收起二维码并刷新设备列表。网络查询失败不表示邀请结束。复制链接是辅助动作，默认不展示长 URL。移除操作须确认；全部移除明确包括当前远程设备，之后可在运行 Owner 的本机使用 CLI 生成新登录链接。设备友好命名不在本轮范围。
