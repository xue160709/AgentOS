# 四工具统一管理与当前 Claude Code 协议 · 最终验收

**2026-12-24 独立正式验收通过。** 按用户补充要求取消 Claude Code 旧版兼容。本轮实现与结论替代此前关于参数降级和用量估算的说明。此前四工具归档保留当时的结果。未调整历史验收断言。

| 验收范围 | 结果 |
| --- | --- |
| [当前协议](ExampleMapping.md)与[设计约束](design.md) | 3/3、3/3 |
| [四工具原场景](../chg-20261224-cli-tools/ExampleMapping.md)与[原约束](../chg-20261224-cli-tools/design.md) | 9/9、4/4 |
| [独立验收员结果](result-4.json) | 12 项场景、7 项约束全部通过，无失败、阻塞或跳过 |
| 工作区基线 | `1493afcd4bd6bef3fcceabfec6444eaf1605c724`，未提交主仓库 |
| 实现和复验提交 | `ef8ec28398f85cd241083003935cbba9496b5bbe`，隔离副本开始与结束均干净 |

## 运行和更新

- 检测、聊天和无工具语音解析使用同一组必需参数。普通会话请求子代理原文，使用 CLI 实际返回的上下文统计。应用不做参数降级，不从前一条模型消息估算用量。
- 程序拒绝启动参数时只返回固定提示，用户正文在握手前不会传给程序。用户可更新或指定已安装的新版。取消更新不会改动账号、路径或偏好。
- 使用 `claude` 2.1.314、Codex 0.177.3 与 DeepSeek Harness 0.2.2-rc.5 连接本机模拟服务。Claude Code 2.1.314 是本次成功实测的版本，没有将其写成最低版本号。Antigravity 使用原有模型和登录，未接入个人密钥。

## 实际检查

以下证据文件相对本地 `test-results/cli-tools/formal-4/verifier`。完整命令、参数和执行记录见该目录的 `report.md`。验收员不修改产品、测试断言或合同。界面见[窗口与用法](view.html)。

| 项目 | 动作与结果 | 证据 |
| --- | --- | --- |
| AC-CCR-001 · DI-1 | 本机 Claude Code 完成流式续聊、审批、拒绝、提问、目录保护、文件撤销、项目 MCP、取消、丢失会话恢复与单轮无工具意图解析。状态来自实际查询 | `claude.log`、`shared.log`、`trace.log`、`targeted.log` |
| AC-CCR-002 · DI-2 | 受控程序拒绝必需参数。设置检测与聊天走同一组参数，未发出用户正文，未泄露标准错误。真实 Electron 窗口显示更新指引，确认框列出目标版本和路径，取消保留原选择 | `targeted.log`、`rejected.log`、`rejected-ui.log`、[提示](preview/tools-incompatible.png)、[更新确认](preview/tools-update-confirm.png) |
| AC-CCR-003 · DI-3 | 四个工具的检测、安装、更新、审批等待、失败回退、账号隔离、历史和主窗口权限回归通过。缺失或停用时没有内置回退 | `installer.log`、`approval-wait.log`、`routes.log`、`ui.log`、`models-ui.log`、`packagecheck.log` |

### 构建与重复验证

| 命令或检查 | 结果 |
| --- | --- |
| `npm run typecheck`、`node_modules/.bin/vite build` | 退出 0。主工作区、验收副本和按锁文件安装的交付副本均已构建 |
| `node --test --test-concurrency=1 --test-timeout=60000 electron/*.test.mjs` | 退出 0，647/647，两份隔离副本各运行一次。独立定向组另验 111/111，部分用例重合 |
| `npm run audit:omni-controls`、`npm run audit:voice-phrases` | 退出 0，原生 294/294、自定义 60/60。540 句无预期偏差，仍含 35 条既有未实现语句 |
| `npm run build:speech-cli`、`electron-builder --dir --mac --publish never` 和 `node scripts/verify-cli-package.mjs <Resources>` | 退出 0。为验证 SDK 移除，用本地 Electron 30.5.1 构建未签名的 macOS arm64 应用，关闭公证与 npm 重建。13,463 个归档条目和 27 项外部资源均无 Claude SDK 或内置程序 |
| `node scripts/verify-claude-cli.mjs`、`node scripts/verify-shared-models.mjs` | 退出 0。Claude Code 个人模型走 Messages，Codex 走 Responses，DeepSeek Harness 覆盖 Messages、Responses、Chat Completions。每条路径两轮，合计 10/10 |
| `electron scripts/verify-voice-window.cjs --cli-tools --project-chat` 及 `--shared-models --project-chat` | 两组退出 0，分别 3/3、8/8。键盘与版本提示扩展组各 4/4。窗口运行生产 renderer 和 preload，外部操作由受控 IPC 或临时程序提供 |

### 握手和隐私复测

独立验收员在真实 CLI 对照组中只统计消息类型和数量，记录了 11 次程序启动和退出、8 条用户消息、7 次成功用量查询，握手前的用户消息为 0。拒绝必需参数的测试程序分别经设置、聊天和语音启动，收到 3 次初始化、0 条用户正文，模型请求和备用路径启动均为 0。账号文件字节、所选路径均未变化，分段输出的原始错误未出现在用户界面。

## 初验记录与边界

- [本次首个快照](result-3.json) `fbb9eeb823188e7ae994c6e6f0a0d2ff081620a8` 运行 646/647，被语音隐私检查拦下。改为只返回固定文字，保留原检查，新提交重新执行全部验证。开发自检失败与修复证据位于 `test-results/cli-tools/current` 的 `red.log`、`tests.log` 和 `intent-privacy.log`。
- 首次四工具开发自检已经在临时目录实际下载 Claude Code 2.1.358、Codex 0.180.0、DeepSeek Harness 0.3.0-rc.4 和 Antigravity 1.6.4，另核对 Claude、Codex 的官方 npm 更新。本轮未改动发行源、安装器或锁文件。独立验收使用受控发行源、临时程序及合成凭据。四工具统一管理的详细测试见[历史记录](../chg-20261224-cli-tools/verification.md)。
- 实机范围为 macOS arm64。没有修改用户既有安装和登录，没有执行真实授权、计费推理、线上搜索、Homebrew 真实升级、发行签名、公证或 Windows、Linux 实机测试。自动化回归使用与原工作区一致的本地应用测试锁文件，该文件受仓库忽略规则影响。干净安装成功，`npm ls --all` 仍报告基线中同一项 A2UI 对等依赖冲突。
