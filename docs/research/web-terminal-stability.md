# Web 终端稳定性与文件浏览器的边界

调研日期：2026-12-02。本文是决策研究，不改变现行产品契约或 F02 验收状态。源码结论优先固定到本机复现使用的 Codex `rust-v0.172.0`；上游 `main` 只作补充。没有安装依赖、替换后端或修改功能实现。

## 建议

**保留终端，先继续使用 xterm.js + App Server `command/exec` PTY；用明确的支持范围和验收门槛控制投入。** 当前证据支持修复 shell 发现这一局部缺陷，没有证据支持为了这次失败引入另一套 PTY 服务。成熟库能承接 OS 细节，但不能替代本产品的认证、进程生命周期、断线语义和流量限制。

这是三个不同层次的决定：

- 产品取舍：是否愿意长期提供用户直接操作宿主 shell 的能力。若不愿意，删终端是合理取舍；它不必由文件浏览器替代。
- 开发先后：若终端和文件浏览器都在目标内，先稳定已有最小终端，再做只读文件浏览器，是可行顺序；两者无必然实现依赖。
- 技术路线：App Server PTY、Owner 原生 PTY、独立终端服务各自把责任放到不同进程，不能仅凭“成熟”二字决定。

右侧面板可以同时承载两类功能；保留其尺寸、布局和开关有复用价值，但面板复用不意味着应当共用终端会话、流协议或后端实现。此处是对现有职责划分的设计判断。

## 已知故障证据与适用范围

本轮诊断已在本机真实 App Server 0.172.0 上得到 A/B 结果：WindowsApps 下的 `pwsh.exe` 被 `where.exe` 找到，但 PTY 创建时报 `CreateProcessW … Access is denied (os error 5)`，终端立即进入 failed；换成真实 PowerShell 可执行文件，shell 保持运行。主诊断使用临时 harness，结论来自实际调用，不是根据网上帖子推测。用户操作中的 Owner 当前在浏览器也显示启动失败和通用 `The terminal process could not run.`；未重启该 Owner，故无法读取它原始 `command/exec` 拒绝内容，WindowsApps 根因对这个 Owner 实例仍是高度相关推断，而非已观测到的同一条原始错误。界面替换启动拒绝细节是源码可见事实。Linux 尚未执行验收，所有观察也不证明其他 Windows 错误具有同一原因。

微软说明 AppExecutionAlias 是包应用的激活入口：PATH 中看似 `.exe` 的特殊条目并非被复制出来的可执行文件。因此“命令能被搜索到”不足以证明它适合该进程创建路径。[Microsoft：Activation via Command Line](https://devblogs.microsoft.com/insidemsix/activation-via-command-line/)

上游确有同类 PowerShell alias 报告，但部分报告是 Windows sandbox 的 `CreateProcessAsUserW`，本机复现是 full-access PTY 的 `CreateProcessW`。二者属于同类发现/启动边界，**不能声称完全相同的执行路径或上游修复已覆盖本项目**。[OpenAI Codex issue #18937](https://github.com/openai/codex/issues/18937)

固定版本的 shell 检测源码已经提供可参考的策略：识别特定 WindowsApps PowerShell 路径及 canonical target，遍历 PATH 候选，允许真实可执行文件并使用已知位置回退。该过滤专为 Windows sandbox 兼容性入口服务；普通 shell 发现保留用户 PATH 顺序。因此不能盲目复制全部算法或屏蔽整个 WindowsApps 目录，其中也可能有有效的 runtime 文件。[Codex 0.172.0 shell_detect.rs](https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/shell-command/src/shell_detect.rs)

实现建议属于推论：服务器应选择可供当前启动后端使用的真实 shell，按顺序尝试合格候选；若拒绝，可在明确没有启动成功的边界内回退。不能把输入重放或运行中错误当成安全的自动重启条件。`realpath`/文件检查可淘汰这次坏 alias，但预检查不是进程一定可启动的证明，仍须处理 spawn 拒绝。

## 现有路线是否正当

官方文档明确支持无 Thread/Turn 的独立 `command/exec`，`tty` PTY，以及后续 write、resize、terminate。它不是通过模型调用拼出来的临时终端。[App Server command execution](https://learn.chatgpt.com/docs/app-server#command-execution)

0.172.0 的 PTY 实现有 Windows ConPTY 分支以及 Unix/Linux 分支，Unix 还维护进程组终止逻辑。跨平台底层不是本仓库自行编写的。不过源码存在这些分支只证明实现能力，不等于本项目的 Linux 配置、断线及清理已验收。[Codex 0.172.0 PTY source](https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/utils/pty/src/pty.rs)

该版本 `command_exec.rs` 直接启动准备好的 argv；Windows restricted-token sandbox 明确拒绝 tty/streaming。当前 dangerFullAccess 选择可走 PTY；未来若改变 sandbox 目标，必须重新检查这一限制。其控制操作只有 write、resize、terminate；输出 cap 达到后截断并停止该输出读取，不能当作可恢复流控。`disableOutputCap` 配合本产品明确的有界队列/超限终止符合当前定位，但不是完整的端到端背压。[Codex 0.172.0 command_exec.rs](https://github.com/openai/codex/blob/rust-v0.172.0/codex-rs/app-server/src/command_exec.rs)

## 方案比较

| 方案 | 能复用什么 | 项目必须承担什么 | 当前建议 |
| --- | --- | --- | --- |
| xterm.js + App Server PTY | 已有 runtime 分发、RPC、OS PTY、现有 terminal 协议和 Owner/Relay | shell 选择、所有权、页面会话、错误、容量与清理 | 首选；先修复并验收 |
| xterm.js + Owner `node-pty` | 成熟 Node PTY API、独立于 Codex runtime 的进程控制 | 原生依赖交付、PTY 生命周期、shell 发现、认证与终止；与原有 runtime 并存 | 当终端必须脱离 Codex 生命周期或已有接口不满足需求时再评估 |
| ttyd | 完整终端服务、现成浏览器传输 | 额外进程/版本、服务入口、Owner 与 Relay 安全整合、Thread cwd/会话映射 | 更适合独立终端部署，当前不是最小变更 |
| WeTTY | 浏览器 + SSH/login 路线 | SSH/系统登录及服务部署，与现有 Owner admission 的整合 | 需求是 SSH web gateway 时再选 |

`node-pty` 官方列明 Linux/macOS/Windows 支持，Windows 使用 ConPTY（1809+），VS Code 是使用者；构建涉及 C++/Python 和平台工具链。它提供 flow-control 能力，但子进程仍以父进程权限运行，且不支持跨多个 Node worker 线程安全共享。它减少底层工作，不会解决我们选错 `pwsh.exe` 的策略问题。[node-pty README](https://github.com/microsoft/node-pty)；仓库 LICENSE 包含 Microsoft MIT 许可文本，分发前仍须检查具体 release 的第三方通知。[node-pty LICENSE](https://github.com/microsoft/node-pty/blob/main/LICENSE)

ttyd 提供独立 HTTP/WebSocket 服务、认证/代理选项并声明 Windows/Linux 支持；它还带自己的服务端口与会话选项。[ttyd README](https://github.com/tsl0922/ttyd) WeTTY 默认非 root 时通过 SSH 连接，root 下使用 `/bin/login`，与当前单 Owner 本机控制模型并不直接对应。[WeTTY README](https://github.com/butlerx/wetty)

xterm.js 负责终端模拟和显示，并不创建 shell；当前已经使用它。官方提示其 write 是异步缓冲接口，生产者过快会导致堆积，示例以 write callback 和水位向 PTY 传播暂停/恢复。故换一个显示组件不会修复 spawn 故障，WebSocket 发送成功也不等于浏览器已经渲染完。[xterm.js flow control](https://xtermjs.org/docs/guides/flowcontrol/) 将终端放进网页还意味着页面脚本可以接触输入及 shell 通道，这是产品权限取舍，不能由库代替判断。[xterm.js security](https://xtermjs.org/docs/guides/security/)

## 文件浏览器不是同一道启动问题

可以复用 Owner/device 授权、Thread 到 workspace 的可信映射、Owner WS/Relay，以及侧栏面板。文件浏览器应通过类型化文件操作访问目录/文件，或经审阅的 App Server filesystem API；不应为列目录而向终端发送 `ls`、`dir` 再解析输出。官方已有 filesystem/watch 能力，但其存在不等于当前 Owner 已授权并实现文件浏览器。[App Server filesystem](https://learn.chatgpt.com/docs/app-server#filesystem)

它无需启动交互 shell，因此不需要解决这个 pwsh alias 故障；它有另一组必须界定的行为：路径与 workspace 边界、符号链接/junction、Windows 路径大小写、权限拒绝、文件编码/大小、目录分页与变更失效。Node 文档明确区分 stat 跟随链接与 lstat 检查链接；realpath 会解析链接；文件监视在不同平台并不完全一致。因此先只读、按需列目录/读小文件，是范围取舍；增加改名、删除、写文件会额外增加语义和竞态问题。[Node 24 filesystem docs](https://nodejs.org/docs/latest-v24.x/api/fs.html)

“共享 workspace 边界”不等于“终端被限制在 workspace”。终端 cwd 只是起始目录；当前 full-access shell 可以 cd 或访问其他宿主路径。若未来文件浏览器承诺 confined workspace，那是它自己的精确授权契约，不能借终端的 cwd 校验来证明。

## 最小下一步与停止条件

1. 保持当前后端，修复 Windows shell 候选/回退，确保已认证终端能看到具体启动错误；不动 OS 权限、执行别名开关或用户安装。
2. 对已承诺的 Windows 与一个实际 Linux 环境完成最小人工验收：打开/输入/Unicode/Ctrl-C/resize/退出，隐藏切换保持，同页短断连，显式终止及 runtime 关闭清理。fixture 测试只锁定可自动化的不变量，不能代替真实 PTY。
3. 维持一页一 Thread 一个 shell、短断线、有限缓冲。暂不增加跨刷新恢复、多人共享、SSH、多 profile、tmux 管理或任意浏览器 executable/env 覆盖。
4. 若 App Server 真实 PTY 在受支持环境持续有无法绕开的缺陷，或产品确定要求“Codex 停止时终端仍存在”，再以 xterm.js + node-pty 做一次有边界的替换评估；若主要目标改成独立 SSH web gateway，再比较 ttyd/WeTTY。

这些是推荐步骤，不是已授权的实现计划，也不是对耗时的承诺。当前调研没有完成 Linux、远程重连、高输出压力或所有 shell 的实测；不宣称存在无需验收的“零跨平台问题方案”。

## 可信度与待确认点

- 高：官方文档的 PTY 接口、固定版本平台分支、当前故障 A/B 观察、各候选项目公开架构。
- 中：保持现有路线投入最小、先最小终端再只读文件浏览器更合适，是基于本仓库现状的工程判断。
- 未验证：真实 Linux runtime、各发行版/容器 `/dev/pts` 条件、实际 shell profiles、目标浏览器高输出压力、Relay 断线清理，以及新版本 runtime 是否改变行为。
- 可进一步展开：Windows shell 发现的精确回退规则；最小跨平台验收门槛；文件浏览器只读 MVP 的权限边界。
