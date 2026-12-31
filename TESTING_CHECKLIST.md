# AgentOS 全量验收清单

- [x] 2026-12-31 [个人对话与按需连接](changes/archive/2026/chg-20261231-personal-chat/verification.md) · 修订 1，独立正式验收 10/10，设计约束 4/4。隔离快照 `ed48e5999f41a79cc57f80cef5b932a8c1295c2d`。真实 Electron，外部账号、CLI 和模型均用替身。

- [x] 2026-12-27 [OmniUI 0.4 与跨页导航](changes/active/chg-20261227-omni-discovery/verification.md) · 修订 1，AC-01 至 AC-08 全部通过。验证快照 `92a3f01c0ecd9fa0ec423771a4585266d0fbd14f`。模拟终稿 100/100，原窗口 76/76，未签名包内 20/20。另有全仓原有的两项前台结果大小断言失败，已在基线复现。

- [x] 2026-12-27 [项目页面插件](changes/archive/2026/chg-20261227-page-plugins/TODO.md) · AC-01 至 AC-06 全部通过。独立快照 `0f2b7ab73e8c934c43fbbacbf8432eaf37a08d16`。

- [x] 2026-12-26 自定义应用与 Agent SDK，修订 1。独立正式验收 `c65fcf146010511bd70513a95b485b898c8eb4b3`，AC-APP-001 至 034 全部通过，DI-01 至 08 已映射。主回归 1,302/1,302，29 个桌面流程、160 组布局。真实调用限 Codex 和合成资料。签名与安装未测，额外工程模板检查有 5 项原有差异，补充阅读检查 4 项依赖私人资料而跳过。[逐项验收](changes/archive/2026/chg-20261226-project-app-sdk/verification.md) · [证据](changes/archive/2026/chg-20261226-project-app-sdk/evidence.md)

- [x] 2026-12-26 持久化 Bot 与聊天，修订 1 独立正式验收 `cb732acafad3d11b4fcef8bdba7097ae5465901b`。AC-BOT-001 至 010、DI-BOT-1 至 6 全部通过。全量 1,016/1,016，独立窗口检查 19 组，CLI 使用本地替身。[验收记录](changes/archive/2026/chg-20261226-bot-profiles/verification.md) · [实测截图](changes/archive/2026/chg-20261226-bot-profiles/screenshots/index.html)

- [ ] 2026-12-26 UserBank 记忆与跨 CLI 接续，修订 11。双仓开发自检通过，38 项独立验收尚未签发，旧服务保持不变。[开发自检](changes/active/chg-20261226-userbank/verification.md) · [独立验收计划](changes/active/chg-20261226-userbank/ExampleMapping.md)

- [x] 2026-12-24 工具账号与型号选择，修订 2 独立验收 84e029f。AC-AUTH-001 至 005 和 DI-1 通过，全量 811/811。[记录](changes/archive/2026/chg-20261224-cli-account/verification.md)

- [x] 2026-12-24 群聊与子对话，修订 1，独立正式验收 `0d21844736466ce47f1e9397a0a641d2050c3985`。AC-GT-001 至 009 和 DI-GT-001 至 004 全部通过，串行回归 793/793。五组生产窗口使用模拟 CLI，另有四端真实回包与用量复算。[验收记录](changes/archive/2026/chg-20261224-group-threads/verification.md) · [完整报告](test-results/group-threads/attempt-3/report.md)

- [x] 2026-12-24 四工具多版本与下载恢复，修订 1，独立复验 aa2e11e。AC-CD-001 至 005 和 DI-1、DI-2 通过，回归 770/770。[记录](changes/archive/2026/chg-20261224-cli-discovery/verification.md)

全量快照为 2026-07-05，模型与聊天增量记录更新至 2026-12-26。
主框架：Electron + React + Vite
验证类别：正式验收（project-verify）
验证范围：正式验收快照覆盖 `prd/*/acceptance.md` 全部 11 个模块、124 个场景；`multimodal-voice-control` 命令窗口混合入口与 BDD 路由审计已纳入本清单

## 2026-12-24 · 旁聊与跨项目线程协作

- [x] 修订 1 独立验收全部通过。AC-01 至 AC-07 共 7 项，DI-1 至 DI-4 共 4 项，受验版本 `f4ea176acdb73a54b6c266aa38ac3095ce5dc1c0`。[验收记录](changes/archive/2026/chg-20261224-thread-collaboration/verification.md) · [窗口与用法](changes/archive/2026/chg-20261224-thread-collaboration/view.html)
- [x] 四个真实 CLI、单次授权求助、两名参与者协作和定向复核。另以临时配置及模拟 CLI 检查生产 Electron 窗口。协作专项 24/24，独立故障补测 6/6，串行全量 741/741。首次并发回归既有 Next 锁测试波动，单独与全量重跑通过。

## 2026-12-26 · MCP 当前连接状态开发自检

- [x] [当前连接和历史测试](changes/active/chg-20261224-mcp/verification.md#mcp-current-connection) 已走查列表、管理页与本机授权。在运行中切换连接状态，核对配置变更、读取失败和对话结束都不会残留绿色。串行回归 957 项通过。最后一轮专项 49 项、隔离桌面 17 项及完整主进程两条路径通过。对话和服务使用临时测试数据。

## 2026-12-24 · MCP 工具连接 P0 + P1 开发自检

- [x] [AC-MCP-001 至 011](changes/active/chg-20261224-mcp/ExampleMapping.md) 修订 1 完成实现与开发自检。专项 28 项、隔离桌面 15 项、最终 Electron 回归 717 项通过。已实查 4 个公开服务。另做主进程重开、空项目、授权恢复、本机 Claude Code 允许与拒绝，以及深浅色和窄窗检查。[实机截图和问题修复](changes/active/chg-20261224-mcp/view.html) · [验证记录与中间失败](changes/active/chg-20261224-mcp/verification.md)
- [ ] 正式验收待完整提交版本和独立桌面复验。第三方真实账号、系统钥匙串、真实聊天模型调用与独立新手体验未覆盖。授权和模型使用本机测试服务。

## 2026-12-24 · Gemini Live 开发自检

- [x] [AC-LIVE-01 至 06](changes/active/chg-20261224-gemini-live/ExampleMapping.md) 在隔离环境完成自检。当前和兼容聊天接口各 8 组窗口检查通过，原语音窗口回归 42 组通过。隔离提交版本的类型检查、生产构建、677 项 Electron 测试和 540 句口语路由检查通过。前期另在开发工作区检查了未签名的 macOS arm64 目录包。
- [ ] AC-LIVE-07 待真实账号和麦克风实拨。未做正式验收，未安装或发布。见[验证条件与证据](changes/active/chg-20261224-gemini-live/verification.md)。

## 2026-12-24 · Claude Code 仅使用当前协议

`chg-20261224-claude-current` 第 1 版，隔离提交 `ef8ec28398f85cd241083003935cbba9496b5bbe`。本节是用户补充要求后的最终结果，取代下方记录中旧版兼容和估算处理。原记录只描述当时的版本。

- [x] [当前协议](changes/archive/2026/chg-20261224-claude-current/ExampleMapping.md) 3/3、约束 3/3，原四个工具回归 9/9、约束 4/4。使用当前本机 2.1.314。缺少必需参数时握手失败、不给程序发出用户正文，显示固定更新提示。原路径与账号保留。
- [x] 语音隐私检查首次拦下异常消息返回。修复后测试 647/647、独立定向 111/111、工具及模型窗口 3/3 与 8/8，键盘和不支持版本的窗口扩展组分别 4/4。实际 macOS arm64 应用包仍不含 Claude SDK 或内置程序。
- 真实工具连接模拟模型，安装、授权采用隔离夹具。详见[最终记录](changes/archive/2026/chg-20261224-claude-current/verification.md)和[窗口](changes/archive/2026/chg-20261224-claude-current/view.html)。

## 2026-12-24 · 模型与工具

`chg-20261224-cli-tools` 第 1 版按[9 个场景](changes/archive/2026/chg-20261224-cli-tools/ExampleMapping.md)和[4 项设计约束](changes/archive/2026/chg-20261224-cli-tools/design.md)独立正式验收。首轮 8/9，修复旧版 Claude Code 首轮退出后，在干净快照 `d3aeb63c4afb0996e7b6912ac829a79033849576` 复验通过 9/9、4/4，无跳过或阻塞。

- [x] macOS arm64，Electron 30.5.1、Node 26.8.1。类型检查、Vite 生产构建、647 项回归和 92 项独立定向检查通过。应用包 13,463 个归档条目和 27 个外部资源均无 Claude SDK 或内置 Claude 程序。
- [x] 工具窗口 3/3，模型窗口 8/8，键盘扩展组 4/4。核对中文深浅主题、英文窄窗口、空环境、安装重试、启停、历史和绑定恢复。受控发行源验证四工具安装与更新，审批中多次点击仅执行一次。
- [x] 两版真实 Claude Code 分别与 Codex、DeepSeek Harness 连接本机模拟服务，每组 10/10 轮。验证权限、提问、文件撤销、MCP、搜索错误、子代理协议和语音路径。
- 四个官方包下载和两种 npm 更新另计开发自检。没有执行用户登录、真实付费模型、真实 Homebrew 升级、发行签名或 Windows 和 Linux 实机检查。详见[验收记录](changes/archive/2026/chg-20261224-cli-tools/verification.md)和[界面](changes/archive/2026/chg-20261224-cli-tools/view.html)。

## 2026-12-24 · 聊天执行过程与子代理

`chg-20261224-chat-timeline` 第 1 版在隔离提交 `1d678f50fbf143d2d1d7e6f2da0d32f85b658620` 独立正式复验通过。6 项场景、4 项设计约束均通过。初验发现回复预览被旋转，修复后按原坐标、截图和补充交互复验。

- 四个后端分别完成只读双文件任务。主工具、子工具与子回复独立可见。Claude Code 使用已有 GLM-5.3 端点，未通过 Anthropic 原生登录。Codex 未返回思考正文或摘要。agy 依据本次任务的本地 CLI 记录核对回复。
- 630 项自动化测试、类型检查与构建通过。正式复验重放首轮真实数据，24 组会话组件及 16 项补充交互通过。另核对生产构建下三种窗口共 12 组，使用隔离数据和受控 IPC。
- [场景](changes/archive/2026/chg-20261224-chat-timeline/ExampleMapping.md) · [逐项证据](changes/archive/2026/chg-20261224-chat-timeline/verification.md) · [四端截图](changes/archive/2026/chg-20261224-chat-timeline/view.html)

## 2026-12-24 · 三工具共享个人模型

`chg-20261224-shared-models` 第 1 版在隔离提交 `284f891789b434be09331fc72549c81a75c4cd93` 独立正式复验通过。7 个场景和 4 项设计约束全部满足，没有失败、跳过或阻塞。初验发现旧账号向新增协议复用已保存密钥。修复后按原脚本复验，DeepSeek 和 OpenRouter 在未重填密钥时均为零请求。

- 616 项自动化测试通过，8 组 Electron 窗口操作，逐张检查 21 张截图。使用生产渲染与预加载构建、隔离数据及模拟 IPC。
- 本机 Claude Code、Codex、DeepSeek Harness 通过模拟上游完成 5 条协议路径共 10 轮流式对话。未调用真实付费接口，未实测个人登录和系统钥匙串。
- [场景](changes/archive/2026/chg-20261224-shared-models/ExampleMapping.md) · [逐项证据](changes/archive/2026/chg-20261224-shared-models/verification.md) · [窗口示例](changes/archive/2026/chg-20261224-shared-models/view.html)

## 2026-12-22 · OmniUI SDK 0.3.0

`chg-20261222-omni-sdk-030` 第 1 版在隔离提交 `be7edab98d7dc48d1f4fa85c4ecefecf1daa1f48` 上独立正式复验通过。10 项场景、5 项设计约束全部满足，无跳过。首轮发现同名服务改工作区后旧批准仍可写入，已修复，4 个原反例现均无写入。macOS 应用实际隐藏与迟到的窗口隐藏通知有单独回归。

- 601 项自动化测试、6 项审计、类型和构建通过。对比原 540 句，没有新增退化。35 句仍属未支持场景。
- 独立 Electron 检查共 76 项，另有 8 项服务配置和 6 项模型、技能补测。打包后从 app.asar 加载，复跑生产双窗和来源检查共 33 项，重复覆盖单列。
- 真实窗口使用隔离输入，未核销下方设备、全局热键、权限弹窗、在线账号与外部打开人工项。批处理和协作撤销只在 SDK 隔离样例验证。[验收场景](changes/archive/2026/chg-20261222-omni-sdk-030/ExampleMapping.md) · [逐项证据与复验命令](changes/archive/2026/chg-20261222-omni-sdk-030/verification.md)

## 2026-12-18 · OmniUI SDK 0.2.0

`chg-20261218-omni-sdk` 第 1 版在隔离提交 `9019e01bbbfc18b9284b6af7c624cae4fa7da954` 上完成独立正式验收。10 项通过，失败、跳过和阻塞均为 0。生产与开发两组 Electron 双窗口各 23 项，另有 Project Chat 1 条跨窗路径与 4 组连续操作。全套 589 项自动化测试通过，540 句与原有预期相符（含 35 句已知能力缺口）。

Apple Speech 助手已编译。转写、模型回复、对话接收端和外部打开使用受控输入，未登记真实麦克风、系统快捷键、在线模型或系统应用启动成功。沿用下方人工核验清单和原历史统计。[本次场景](changes/archive/2026/chg-20261218-omni-sdk/ExampleMapping.md) · [命令、证据和复验方法](changes/archive/2026/chg-20261218-omni-sdk/verification.md)

## 2026-12-12 · 多后端对话与审批修复

`chg-20261212-harness-interaction-fixes` · revision 1 · `b0c3592fe55f2db1cfd70f3b8da0323fd4b6210b`。本次增量验收为 AC-HARNESS-001 至 019，19 项通过，0 项待补验。129 项定向测试和类型检查通过。离线 Electron 多窗、安装版 CLI 握手与真实 dsh 两轮分开记录。见[执行记录](changes/archive/2026/chg-20261212-harness-interaction-fixes/test-results/verification-summary.md)及[任务清单](changes/archive/2026/chg-20261212-harness-interaction-fixes/TODO.md)。以下历史范围的统计保持原样。

## 增量验收矩阵：项目专属 `.agentos` Runtime（change revision 3）

> 状态：Revision 3 已实现并通过自动化 Development Check；真实 Electron GUI 路径仍待正式验收。本矩阵不改写上方历史正式验收总数。

| 合同 | 最小验证 | 预期 | 状态 |
| --- | --- | --- | --- |
| 固定项目根与 owner | 项目根有 `package.json` 而 `.agentos/` 缺失；再创建合法 `.agentos/package.json` | 前者 `not_initialized` 且不 spawn；后者仅以 `.agentos` 注册 `owner=project` / `project-home` | ✅ 自动化通过；GUI 待验收 |
| Workspace 显式目录 | 创建、恢复和重定位 Workspace Runtime，并在项目下存在 `.agentos/` | `owner=workspace`、只读取显式目录，完全不发现/加载 `.agentos/` | ✅ 自动化通过；GUI 待验收 |
| Tab/host 归属 | 请求让 project-owned Definition 进入 Workspace Tab，并分别创建 project-home/workspace-tab Preview | 无项目 Runtime Tab 入口；Workspace Tab 拒绝 project owner；各 host 只接受匹配 owner | ✅ 自动化与 seam audit 通过；GUI 待验收 |
| 未初始化、创建与信任 | main-window 点击缺失 `.agentos` 项目的创建入口；随后出现目录 | 仅 main-window capability 可调用；打开/聚焦对应独立 Chat 窗口，在其中创建并选中线程、提交请求；主窗口不创建/选中空对话；不建空工程、不运行 npm；重新发现后仍要求显式信任 | ✅ 自动化通过；GUI 待验收 |
| symlink escape | `.agentos` 是指向项目 realpath 外部的符号链接 | 拒绝且不 spawn | ✅ 自动化通过 |
| 静态产物边界 | 在 `.agentos` 内构建成功后，触发失败、取消和迟到 generation | cwd/output/fingerprint 仅覆盖 `.agentos`；成功原子切换 last-good，失败保留旧产物 | ✅ 完整 Electron 回归通过；GUI 待验收 |
| 项目聊天 prompt 最小 scope | 分别提交独立项目 Chat 普通/编辑重提、Main-owned 创建编排、主窗口普通 Chat、Agent command、Website task、Task/Home managed run、Workspace/非项目、路径失效项目请求 | 仅前两类注入绝对 `.agentos` 路径；cwd 仍为项目根；资格由 Main capability/编排派生 | ✅ 自动化通过；GUI 待验收 |
| prompt root/scope 不可伪造 | 合格与不合格 sender 在 payload 中伪造 `runtimeRoot`、prompt-scope 或等价字段 | Main 忽略/拒绝调用方字段；root 只由权威项目路径派生，资格只由 sender capability/编排派生 | ✅ 自动化通过 |
| 创建入口 capability | 由独立 Chat、Preview、subframe 和未知 renderer 调用专用 IPC | 全部被拒绝；仅 main-window capability 可编排独立 Chat 窗口与线程 | ✅ 自动化通过；GUI 待验收 |
| 写错落点反馈 | 项目 run 后 `.agentos` 仍缺失且项目根新增疑似网页工程 | 只提示目标路径；不搬运、不复制、不删除、不自动重试 | ✅ 自动化与 source audit 通过；GUI 待验收 |

## 结论

| 状态 | 数量 | 说明 |
| --- | --- | --- |
| ✅ 通过 | 115 | 可通过单元/集成测试、静态源代码审计、浏览器 smoke、打包 smoke 或专用验收 smoke 证明 |
| ❌ 失败 | 0 | 无 |
| ⚠️ 跳过 | 9 | 仅限真实 Electron GUI / macOS 系统权限 / live Provider / 本机应用置前 / 默认浏览器打开场景，已写入人工验证步骤 |
| 阻塞 | 0 | 无阻塞 |

## 命令证据

| 命令 / smoke | 结果 | 摘要 |
| --- | --- | --- |
| `npm run typecheck` | ✅ | TypeScript 检查通过 |
| `npm run test:electron` | ✅ | 97/97 通过；覆盖 omni intent SDK 工具隔离、`system.openApp` 注入防护、语音窗口 IPC、speech 多窗口路由、SDK system action normalizer、配置化规则解析审计、端到端问答审计、manual-only readiness 门禁、语音窗口状态机、settings.describe 纯函数与悬浮窗回显映射、omni 控件覆盖摘要、BDD 自动路由、全 TSX 原生控件与非原生交互控件语义门禁 |
| `node --test electron/omni-intent-voice.test.mjs` | ✅ | 18/18 通过；覆盖 `settings.describe` 真实规则解析、模型设置与 controls topic 摘要纯函数、端到端问答审计、manual-only readiness 门禁、悬浮窗结果映射、SDK system action normalizer、语音窗口状态机、命令窗口自动/命令/聊天模式、`system.openUrl` 安全 executor、非法 URL guard、控件语义标签、全 `src/**/*.tsx` 原生控件 AST 门禁和非原生交互控件 AST 门禁 |
| `npm run audit:voice-command-bdd` | ✅ | 50/50 通过；直接解析 `voice-command-bdd.md` 命令清单，验证 18 条 AgentOS 直接命令为 `command`、30 条系统级任务为 `agent_task`、2 条问答为 `answer` |
| `npm run audit:omni-controls` | ✅ | 输出 35 个 TSX 文件、177/177 原生控件、52/52 非原生交互控件、missing 0；与 `settings.describe.controls` 运行时摘要共用审计口径 |
| `npm run audit:omni-rules` | ✅ | 8/8 通过；直接调用 omni-ui `createConfiguredRuleResolver`，验证模型厂商统计、控件接入统计、搜索设置与 Google/谷歌安全网页问句命中预期 action，并确认 Safari 开放应用名不被本地规则误匹配 |
| `npm run audit:omni-answers` | ✅ | 3/3 通过；串联配置化规则解析、`settings.describe` 快照读取和 `voice-result` 回显映射，验证模型厂商、控件接入统计、当前页面摘要会产出安全的命令窗口答案 |
| `npm run audit:omni-manual-readiness` | ✅ | 9/9 通过；检查剩余 manual-only 场景的 acceptance 跳过状态、人工验证步骤、全量清单行与源码支撑 |
| TypeScript AST 控件审计 | ✅ | 35 个 TSX 文件中 177/177 个原生 `<button|input|select|textarea>` 控件具备 `data-mm-*` 或语义 ref 覆盖，gap 0 |
| TypeScript AST 非原生交互审计 | ✅ | 35 个 TSX 文件中 52/52 个自定义交互元素具备 `data-mm-*`、`semantic` prop 或语义 ref 覆盖，gap 0 |
| `node --test electron/claude-agent-runner-web-search.test.mjs electron/agent-mode-settings-store.test.mjs` | ✅ | 19/19 通过；覆盖 Brave/Tavily Key 池 fallback、聚合失败脱敏、Provider Test fallback 元数据和旧单 Key 到单元素池迁移 |
| WebSearch Key Pool selector/source audit | ✅ | 23 项源码核对通过；覆盖 `[data-testid="web-search-key-pool"]`、Key 池输入、保存按钮、Provider Test 状态、上移/下移/删除/添加控件和脱敏 fallback 代码路径 |
| `npm run test:home-plugin` | ✅ | 命令执行成功；当前仓库无 `.agents/home-plugins/project-home`，脚本按预期跳过 |
| `node test-results/full-acceptance-smoke.mjs` | ✅ | 覆盖 Agent Mode、runtime context、Generative UI、Home Plugin、模型设置、任务 Home Plugin |
| `bash .codex/scripts/check-acceptance.sh --all` | ✅ | 11 个 acceptance 契约结构检查通过 |
| `python3 .codex/scripts/agentic_drift_check.py` | ✅ | 11 个 acceptance 契约 inspected，无状态漂移失败 |
| `git diff --check` | ✅ | 无 whitespace 错误 |
| `./node_modules/.bin/vite build` | ✅ | renderer、Electron main/preload build 通过 |
| `npm run build:local` | ✅ | 本地 Electron 打包通过，生成 macOS app/dmg/zip blockmap；本地模式按预期跳过 notarization |
| `npm run build` | ✅ | 生成 `dist/index.html` + `dist/voice.html`，Electron main/preload build 通过，生成 macOS app/dmg/zip；notarization 因未配置选项按预期跳过 |
| `curl -I http://127.0.0.1:5181/` | ✅ | Preview server 返回 HTTP 200 |
| Chrome headless preview smoke | ✅ | 空工作区页面非空渲染，存在 `初始化工作区`、`添加你的第一个项目`、`选择文件夹` 等关键 UI |
| `npm run lint` | ⚠️ | `package.json` 未定义 `lint` script |
| `npm run test` | ⚠️ | `package.json` 未定义通用 `test` script；项目使用 `test:electron` / `test:home-plugin` |

## 模块映射

| 模块 | 场景数 | 结果 | 主要证据 |
| --- | ---: | --- | --- |
| `prd/agent-mode/acceptance.md` | 11 | 11 ✅ | `full-acceptance-smoke`、`test:electron`、MCP selector audit |
| `prd/agentos/acceptance.md` | 4 | 4 ✅ | `test:electron`、Chrome preview screenshot |
| `prd/chat-agent-runtime/acceptance.md` | 20 | 20 ✅ | `test:electron`、`full-acceptance-smoke`、Provider smoke、MCP selector audit、WebSearch Key Pool tests |
| `prd/desktop-shell-settings-release/acceptance.md` | 21 | 18 ✅ / 3 ⚠️ | `typecheck`、`test:electron`、`build:local`、browser smoke、manual-only notes、manual readiness audit、WebSearch Key Pool selector/source audit |
| `prd/file-context/acceptance.md` | 6 | 6 ✅ | `test:electron` project-content coverage |
| `prd/home-plugin/acceptance.md` | 6 | 6 ✅ | `full-acceptance-smoke` Home Plugin runner coverage |
| `prd/model-settings/acceptance.md` | 10 | 10 ✅ | `full-acceptance-smoke`、`test:electron`、MCP selector audit |
| `prd/multimodal-voice-control/acceptance.md` | 26 | 20 ✅ / 6 ⚠️ | `typecheck`、`test:electron`、`node --test electron/omni-intent-voice.test.mjs`、`audit:voice-command-bdd`、TypeScript AST 控件审计、source audit、manual-only notes、manual readiness audit |
| `prd/persistence/acceptance.md` | 6 | 6 ✅ | `test:electron` workspace-session coverage、source audit |
| `prd/task-home-plugin/acceptance.md` | 8 | 8 ✅ | `full-acceptance-smoke` Task Home Plugin coverage |
| `prd/workspace-session/acceptance.md` | 6 | 6 ✅ | `test:electron` workspace-session coverage、Chrome preview screenshot |

## 跳过项

| 模块/场景 | 原因 | 本地人工验证步骤 |
| --- | --- | --- |
| `desktop-shell-settings-release` / 启用 close-to-tray | 需真实 Electron 托盘与窗口关闭事件 | 打开 Electron 应用，开启“关闭到托盘”，点击窗口关闭按钮，确认主窗口隐藏且托盘图标可恢复窗口 |
| `desktop-shell-settings-release` / 用户开始语音输入 | 需真实 macOS 语音/麦克风权限与 speech helper 事件 | 打开 Electron 应用，点击“语音输入”，授权麦克风/语音识别，确认输入框收到转写文本 |
| `desktop-shell-settings-release` / 用户拒绝语音权限 | 需真实 macOS 权限拒绝状态 | 在系统设置中拒绝应用麦克风/语音识别权限，点击“语音输入”，确认页面显示权限恢复提示 |
| `multimodal-voice-control` / 规则未命中时由 SDK 解析执行 | 需真实可用模型 Provider 与 live SDK 调用 | 配置 Provider，提交规则无法命中的口语命令，确认 `[omni-intent] start/done` 日志与主窗口 action 执行 |
| `multimodal-voice-control` / 快捷键唤起悬浮窗并完成一次语音命令 | 需真实 Electron GUI、全局快捷键、麦克风与语音识别授权 | 按 Option+Space 或托盘入口打开悬浮窗，录音“新建对话”，停止并提交，确认主窗口新建 thread |
| `multimodal-voice-control` / 语音权限拒绝 | 需真实 macOS 权限拒绝状态 | 在系统设置中拒绝麦克风或语音识别权限，悬浮窗点击开始，确认恢复提示与可重试状态 |
| `multimodal-voice-control` / helper 进程异常退出可恢复 | 需真实 speech helper 进程与窗口状态观察 | 录音中 kill `AgentOS Speech Helper`，确认悬浮窗错误提示且再次开始可恢复 |
| `multimodal-voice-control` / 打开常用应用 | 会真实启动本机应用并依赖 live Provider + GUI 回显 | 配置可用 Provider 后提交“打开 Safari 应用”，确认 SDK 解析、Safari 置前且悬浮窗/命令入口回显“已打开 Safari” |
| `multimodal-voice-control` / 打开 Google 页面 | 需真实 Electron GUI 与默认浏览器副作用 | 提交“打开 Google 页面”，确认默认浏览器打开 `https://www.google.com` 且命令入口回显“已打开 Google 页面” |

## 证据文件

| 文件 | 说明 |
| --- | --- |
| `test-results/verification-summary.md` | 本轮正式验收汇总 |
| `test-results/full-acceptance-smoke.mjs` | 全量补充 smoke 脚本 |
| `test-results/full-acceptance-smoke-output.json` | smoke 输出 JSON |
| `test-results/agentos-preview-empty-workspace.png` | Chrome headless 空工作区截图 |
| `test-results/multimodal-voice-control-verification.md` | omni-ui 多模态融合与语音控制正式验收细证据 |

## 增量验收：命令窗口命令 + 聊天混合入口（2026-07-05）

| 模块/场景 | 验证步骤 | 预期结果 | 状态 | 证据类型 | 证据 | 可回归 | 备注 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `multimodal-voice-control` / 自动模式下普通问题进入当前聊天 | 运行 `npm run audit:voice-command-bdd`、`node --test electron/omni-intent-voice.test.mjs` 与 `npm run test:electron` | 「当前的业务逻辑是什么」类问句在自动模式下分类为 `answer`，通过当前 Chat 的 `submitPromptInThread` / `submitPromptInNewThread` 提交，不进入 omni action 执行 | ✅ | unit/integration + static | BDD audit 50/50；targeted 18/18；electron 97/97 | 是 | 不启动真实 Electron GUI，回显 selector 已在 source audit 覆盖 |
| `multimodal-voice-control` / 命令模式下仍强制执行 AgentOS 命令解析 | 运行同上，并检查命令窗口模式 UI 与 IPC payload | 命令模式发送 `{ utterance, mode: 'command' }`，主窗口沿用 omni-ui 命令链；BDD #13-#30 均保持 `command` | ✅ | unit/integration + static | BDD audit command 18；targeted 18/18 | 是 | 低风险应用内命令仍直接执行 |
| `multimodal-voice-control` / 自动模式下系统级任务交给 Claude Agent SDK | 运行同上 | 「打开蓝牙设置」「关闭当前窗口」等 30 条系统级 BDD 均分类为 `agent_task`，提交到当前 Chat 的 Claude Agent SDK，而非新增本地 macOS 硬编码规则 | ✅ | unit/integration + static | BDD audit agent_task 30；targeted 18/18 | 是 | 本轮修正了「关闭当前窗口」被内部命令误判的问题 |
| `multimodal-voice-control` / 聊天模式直接发送到当前对话 | 运行 `node --test electron/omni-intent-voice.test.mjs` 与 `npm run test:electron` | 聊天模式跳过 omni 解析，直接调用当前 Chat；无当前 thread 时创建新 thread 后提交 | ✅ | unit/integration + static | targeted 18/18；electron 97/97 | 是 | 覆盖 `voice-window-mode-chat` 和 ChatPage handle seam |

## 增量验收：omni 控件语义与 settings.describe（2026-07-05）

| 模块/场景 | 验证步骤 | 预期结果 | 状态 | 证据类型 | 证据 | 可回归 | 备注 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `multimodal-voice-control` / 命令窗口读取模型设置页安全摘要 | 运行 `npm run audit:omni-answers`、`npm run audit:omni-rules`、`node --test electron/omni-intent-voice.test.mjs`、`npm run test:electron` 和 TypeScript AST 控件审计 | 「现在设置了多少模型厂商」经真实配置化规则解析命中 `settings.describe`，回显 provider 数量/名称/当前模型/API Key 配置状态摘要，不泄露 Key 明文 | ✅ | unit/integration + static | 18/18 targeted；97/97 electron；answer audit 3/3；rule audit 8/8；177/177 native AST；52/52 custom AST | 是 | 真实 GUI 回显由独立命令窗口 selector 提供，本轮不启动 Electron 窗口 |
| `multimodal-voice-control` / 命令窗口读取 omni 控件接入统计 | 运行 `npm run audit:omni-answers`、`npm run audit:omni-rules`、`node --test electron/omni-intent-voice.test.mjs` 与 `npm run audit:omni-controls`，校验 controls topic 真实规则解析、悬浮窗结果映射和 `coverage-summary` 与 AST 审计对账 | 「还有多少控件没有实现」命中 `settings.describe.controls`，回显静态缺口、原生/非原生覆盖数、当前页面对象数，并说明 manual-only 不等于控件缺口 | ✅ | unit/integration + static | 18/18 targeted；97/97 electron；answer audit 3/3；rule audit 8/8；audit missing 0 | 是 | 运行时可回答控件接入数量，真实 GUI 回显仍由独立命令窗口 selector 复验 |
| AgentOS 全 TSX 原生控件 omni 显式语义 | TypeScript AST 遍历 `src/**/*.tsx` 中的 `<button>`、`<input>`、`<select>`、`<textarea>` | 每个控件具备 `data-mm-*` 或语义 ref；敏感字段只标记 sensitive | ✅ | static + unit/integration | 35 个 TSX 文件，177/177，gap 0 | 是 | 覆盖主窗口、设置页、项目首页、Composer、状态、文件面板、独立语音命令窗口与侧栏上下文菜单 |
| AgentOS 非原生交互元素 omni 显式语义 | TypeScript AST 遍历 `src/**/*.tsx` 中的链接、summary、role button/menuitem/option/separator 与自定义点击控件 | 每个自定义交互控件具备 `data-mm-*`、`semantic` prop 或语义 ref；纯 dialog/listbox 容器和 backdrop/panel 容器不计入控件 | ✅ | static + unit/integration | 35 个 TSX 文件，52/52，gap 0 | 是 | 覆盖 API Key 获取链接、关于页链接、侧栏分隔条、TODO 卡片、file diff/status summary 等 |
| `multimodal-voice-control` / 语音悬浮窗状态机自动化部分 | 运行 `node --test electron/omni-intent-voice.test.mjs` 并导入 `src/voice-state.ts` 纯状态模块 | final 文本优先提交；`speech_denied` 产生权限恢复提示；`helper_exited` 进入错误但可重试状态；过期执行结果不污染当前命令 | ✅ | unit/integration | targeted state reducer test | 是 | 真实 macOS 权限、全局快捷键、speech helper 进程和 GUI 回显仍按上方 ⚠️ 人工项复验 |
| `multimodal-voice-control` / 非法网页地址不执行 | 运行 `node --test electron/omni-intent-voice.test.mjs` 并审计 `normalizeExternalUrl` / `openExternal` IPC | 非 HTTP/HTTPS 或无有效 host 的 URL 被拒绝，返回 `invalid_url`，不调用默认浏览器 | ✅ | unit/integration + static | targeted test + source audit | 是 | 不依赖真实浏览器 |
| `multimodal-voice-control` / 打开 Google 页面 | 运行配置化规则审计、SDK system action normalizer 测试并复查 `system.openUrl` executor；真实打开留给用户本机 GUI | Google/谷歌本地安全规则会直接命中 `system.openUrl`，SDK 输出也会绑定回当前 page target，安全 executor 存在；默认浏览器真实打开需人工确认 | ⚠️ | skipped + unit/integration + static | targeted test + 用户本地步骤 | 否 | 需真实 Electron GUI 与默认浏览器副作用 |
| AgentOS 剩余 manual-only 场景 readiness 门禁 | 运行 `npm run audit:omni-manual-readiness` | 9 个跳过场景均保留 acceptance 跳过状态、人工验证步骤、全量清单行和源码支撑；manual-only 不被误计为控件接入缺口 | ✅ | static + docs + source audit | 9/9 readiness | 是 | 这些场景仍需真实 GUI / macOS 权限 / live Provider / 默认浏览器副作用才能盖 ✅ |

## 增量验收：WebSearch API Key 池（2026-06-24）

| 模块/场景 | 验证步骤 | 预期结果 | 状态 | 证据类型 | 证据 | 可回归 | 备注 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `chat-agent-runtime` / API Key 池按顺序轮询 | 运行 `node --test electron/claude-agent-runner-web-search.test.mjs electron/agent-mode-settings-store.test.mjs` 与 `npm run test:electron` | Brave/Tavily 在前置 Key 认证/配额失败时尝试后续 Key，成功结果带脱敏 `credential` 元数据 | ✅ | unit/integration | 19/19 targeted；78/78 electron | 是 | 不调用真实外网 Key，使用 mock fetch |
| `chat-agent-runtime` / API Key 池全部失败时脱敏汇总 | 运行同上 targeted/electron 测试 | 聚合错误包含失败类型数量和恢复建议，不包含 API Key、Bearer、完整 header | ✅ | unit/integration | 19/19 targeted；78/78 electron | 是 | 覆盖 auth + quota 组合失败 |
| `desktop-shell-settings-release` / 配置 Provider API Key 池 | 执行 WebSearch Key Pool selector/source audit | 设置页存在 Key 池列表、输入、添加、删除、上移、下移稳定控件，且保留池顺序逻辑 | ✅ | static | 23 项 selector/source audit | 是 | Electron GUI 点击未单独启动，使用源码与测试证据 |
| `desktop-shell-settings-release` / 保存并重载 Provider API Key 池 | 运行 `electron/agent-mode-settings-store.test.mjs` 与 source audit | 受控设置保存数组字段，旧单 Key 迁移为单元素池，空白条目被归一化移除且不泄漏明文 | ✅ | unit/integration | 19/19 targeted；78/78 electron | 是 | 覆盖 store 持久化与归一化 |
| `desktop-shell-settings-release` / 测试 Provider API Key 池 | 运行 `electron/claude-agent-runner-web-search.test.mjs` 与 source audit | Provider Test 按池顺序 fallback，成功状态显示 fallback 尝试元数据，不展示 Key 明文 | ✅ | unit/integration + static | 19/19 targeted；23 项 selector/source audit | 是 | 使用 mock fetch，不依赖真实 Provider |

## 未覆盖项

- 真实 Brave/Tavily 外网成功搜索不作为本轮通过条件；请求映射、缺凭据、HTTP 错误分类与脱敏通过本地测试和 Provider smoke 验证。
- Electron 托盘、macOS 语音/麦克风权限、全局快捷键、live Provider 意图识别、真实打开本机应用和默认浏览器网页打开必须在用户本机 GUI 中人工确认，已在对应 acceptance 场景标记为 `⚠️`。
- 全页面点击式 Playwright E2E 尚未沉淀为仓库脚本；本轮以 Electron 单元/集成测试、selector audit、浏览器 smoke 和专用 Node smoke 组合验收。

## 剩余 manual-only 场景复验（2026-06-24）

| 模块/场景 | 本轮动作 | 状态 | 证据类型 | 结论 |
| --- | --- | --- | --- | --- |
| `desktop-shell-settings-release` / 启用 close-to-tray | 复查 `electron/main.ts` close handler、托盘恢复入口；运行 `npm run typecheck`、`npm run test:electron`、`check-acceptance --all`、drift check | ⚠️ | skipped + static | 代码路径存在，但仍需真实 Electron 托盘与窗口关闭事件确认，不能无 GUI 证据盖 ✅ |
| `desktop-shell-settings-release` / 用户开始语音输入 | 复查 `electron/speech-recognition.ts` status/partial/final 转发；运行当前集成测试 | ⚠️ | skipped + static | 事件桥接代码存在，但需真实 macOS Speech/Microphone 授权和 speech helper 事件，不能无系统权限证据盖 ✅ |
| `desktop-shell-settings-release` / 用户拒绝语音权限 | 复查 speech helper error 转发与状态置错路径；运行当前集成测试 | ⚠️ | skipped + static | 错误事件路径存在，但需真实 macOS 权限拒绝状态，不能无系统权限证据盖 ✅ |

## 2026-12-18 语音命令窗独立增量验收

[语音控制可靠性](changes/archive/2026/chg-20261217-voice-reliability/product.md) revision 1 由独立验收者按 [11 个场景](changes/archive/2026/chg-20261217-voice-reliability/ExampleMapping.md) 核对。固定版本为 `d3fc34d1aa8e1da672c0c96af1a4d29f6d6159b7`，仅提交到一次性隔离副本，基线为 `c7d45e176b592eae6ed5235f5124f02a66226543`。11 项通过，失败、跳过、阻塞及被替代均为 0。历史 124 个场景中的人工项维持原状态。

- `npm run test:electron` 通过 110/110。类型检查、6 项审计、Swift 助手编译、Vite 和开发开关构建的退出码均为 0。
- 真实 Electron 与 preload 下，生产版和开发开关版双窗各 16/16，独立补验 3/3。语音事件、模型、外部打开、系统快捷键及聊天端点受控，未验证实际设备、联网服务或外部程序副作用。
- [逐项证据与命令](changes/archive/2026/chg-20261217-voice-reliability/verification.md) · [独立统计](changes/archive/2026/chg-20261217-voice-reliability/evidence/crosscheck.json) · [540 句预期和实际结果](changes/archive/2026/chg-20261217-voice-reliability/voice-phrases-results.md)。35 句已知能力缺口单列。
