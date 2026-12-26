# AgentOS 产品 TODO

> 2026-07-05 重整：原 agentic runtime 优化清单（§1–§13，全部完成）已归档到 `docs/archive/TODO-agentic-runtime-2026-06.md`。
> 本文件记录产品任务和验收入口。原模块场景见 `prd/<模块>/acceptance.md`，增量变更场景见对应的 `ExampleMapping.md`。

## §1 项目概览

- 工具形态：Electron 桌面应用（macOS 优先）+ Vite 5 + React 19 + TypeScript。
- 产品名称：AgentOS —— 面向本地项目与长期任务的桌面 Agent 工作台。
- 2026-07-05 模块验收快照：11 个 prd 模块、124 个验收场景中 115 ✅ / 0 ❌ / 9 ⚠️ / 0 ⬜（`desktop-shell-settings-release` 的真实托盘/macOS 语音权限人工项；`multimodal-voice-control` 的 live Provider、真实语音悬浮窗、helper 异常恢复、真实打开应用与默认浏览器打开人工项）。
- 本节主线为 **omni-ui 多模态组件融合和语音命令窗口**。第一阶段可靠性修复见 [验收记录](changes/archive/2026/chg-20261217-voice-reliability/verification.md) 和 [540 句口语报告](changes/archive/2026/chg-20261217-voice-reliability/view.html)。这批增量检查与原模块的人工项分开计数。

## UserBank 记忆与跨 CLI 接续

- [x] 修订 11 双仓实现与开发自检。userbank-core/cli 单独维护内核、命令和 Skill，AgentOS 锁定上游并打包。已验证隔离画像预览、工作记忆 Hook、长期记忆、AgentOS 管理页和本地测试包。[一页总览](changes/active/chg-20261226-userbank/view.html) · [开发证据](changes/active/chg-20261226-userbank/verification.md)
- [ ] 先固定上游版本，再完成剩余兼容与三端实测、正式分发和回退演练，冻结候选版本并独立验收 38 项。通过后才执行 2 项现场复查。当前未动旧服务。[执行清单](changes/active/chg-20261226-userbank/TODO.md) · [验收](changes/active/chg-20261226-userbank/ExampleMapping.md)

## 右侧多标签工作区

- [x] 复制文件路径和打开所在目录，独立验收 4/4。[截图](changes/archive/2026/chg-20261225-file-actions/view.html) · [记录](changes/archive/2026/chg-20261225-file-actions/TODO.md)

- [x] 聊天文件预览与终端启动目录，独立验收 5/5。[截图](changes/archive/2026/chg-20261225-workspace-media/view.html) · [记录](changes/archive/2026/chg-20261225-workspace-media/TODO.md)

- [x] 文件、浏览器、终端、BTW 与协作。独立验收 5/5。[实机截图](changes/archive/2026/chg-20261225-side-tabs/view.html) · [验收](changes/archive/2026/chg-20261225-side-tabs/TODO.md)

## 聊天智能界面

- [x] 内置组件优先，仅普通聊天支持受限 HTML 插图。开发自检通过，正式验收延后。[界面](changes/deferred/chg-20261224-chat-ui/view.html) · [自检](changes/deferred/chg-20261224-chat-ui/TODO.md)

## 项目应用

- [x] 多文件夹项目与原生自定义首页。点项目名打开应用，点 ＋ 进入聊天。运行日历、日报、写作和三个 Neon 示例已完成开发自检，正式验收延后。[实测](changes/deferred/chg-20261224-project-app/view.html) · [记录](changes/deferred/chg-20261224-project-app/TODO.md)
- [x] 19 个阅读项目和写作已接通真实资料、证据回查、书桌与发布反馈。开发自检 410 项测试、41 个阅读交互场景通过。正式验收延后。[操作地图](integrations/intelligent-pages/columns.md) · [自检](changes/deferred/chg-20261226-native-columns/TODO.md)
- [x] 19 个阅读栏目和写作拆为 20 个独立项目。原生入口、只读资料查询、重复导入保护已接入。开发版实测新增 18 项、跳过 2 项、失败 0 项，逐项打开，正式验收延后。[使用说明和限制](integrations/intelligent-pages/README.md#导入真实资料)
- [x] 运行日历、日报与写作原生页第二轮对齐。日历与日报可按原路径返回，原稿按筛选结果翻期，写作可切换相邻文稿、回查引用并从菜单重试保存。[使用与开发自检](integrations/intelligent-pages/README.md#日历日报与写作联动)

## 模型与工具

- [x] 四工具列表直显连接与账号状态、Codex 与 Antigravity 型号发现。独立验收通过。[界面](changes/archive/2026/chg-20261224-cli-account/view.html) · [验收](changes/archive/2026/chg-20261224-cli-account/verification.md)

- [~] [微信聊天](changes/active/chg-20261224-weixin/TODO.md) 全局扫码、当前 CLI 对话、主动发文字与附件、任务通知、日报和单选答题已自检。6 项回归已修复，微信分支 691 项通过，待真实账号联调。

- [x] 四工具多版本发现、原渠道更新与下载恢复。5 项独立验收通过。[界面](changes/archive/2026/chg-20261224-cli-discovery/view.html) · [验收](changes/archive/2026/chg-20261224-cli-discovery/verification.md)


- [x] Token 用量复用本地缓存，刷新只解析新增或变化的会话。首次打开分批展示，刷新保留上次结果，修正 Codex 分支继承量。19 项开发自检通过，已核对本机近 7 天记录和 Electron 宽窄布局。[自检记录](electron/cli-activity.test.mjs)

- [x] **命令窗口** 打开即可输入，显示投递目标和去向。支持 `/` 查找操作及项目技能，换对话后保留草稿并暂停提交。开发自检通过。[实测界面](changes/archive/2026/chg-20261226-command-window/view.html) · [自检记录](changes/archive/2026/chg-20261226-command-window/verification.md)

- [~] **Gemini Live** 已接入全局设置和命令窗口。密钥管理、实时通话和项目操作已完成开发自检，待真实 Google 账号和设备实拨。[任务](changes/active/chg-20261224-gemini-live/TODO.md) · [自检记录](changes/active/chg-20261224-gemini-live/verification.md)

- [~] **MCP 工具连接 P0 + P1** 11 项均已实现并完成开发自检。推荐、链接、JSON 与手动配置均已接入，默认仅当前项目可用。4 个免登录服务实查成功，待独立验收。[11 项 TODO](changes/active/chg-20261224-mcp/TODO.md) · [实机体验](changes/active/chg-20261224-mcp/view.html) · [验证记录](changes/active/chg-20261224-mcp/verification.md)

- [ ] 最近会话按 CLI 和时间组织，优化侧栏响应。已实现并自检，待独立验收。[任务](changes/active/chg-20261224-recent-navigation/TODO.md)
- [x] 项目列表下方的最近主对话、聊天内子代理与全局设置首页 Token 用量，以及四个 CLI 的思考强度选择与执行。[6 项验收与四工具实测](changes/archive/2026/chg-20261224-recent-usage/verification.md)

- [x] **当前交付** 仅使用支持完整运行参数的本机 Claude Code。缺少必需能力时引导更新，无参数降级或用量估算。新增 3/3 与四工具回归 9/9 独立通过，验收版本 `ef8ec28`。[界面与用法](changes/archive/2026/chg-20261224-claude-current/view.html) · [最终验收](changes/archive/2026/chg-20261224-claude-current/verification.md)

- [x] 首轮交付已统一四个工具的检测、安装、启停与更新。已移除 Claude Code SDK，Claude 仅通过本机程序运行。独立正式复验 9/9，设计约束 4/4，验收版本 `d3aeb63`。[界面与用法](changes/archive/2026/chg-20261224-cli-tools/view.html) · [验收记录](changes/archive/2026/chg-20261224-cli-tools/verification.md)

## 聊天执行过程

- [x] **按返回顺序显示思考、正文和工具**（2026-12-26）修复 Claude 混合快照、重复或缺失分块编号、生成中正文移位和长回复前文被隐藏。110 项定向测试通过，Electron 离线回放四端 24 组并验证九步交错流、历史恢复与独立窗口。已合并且没有边界的旧记录无法还原。

- [x] **Thinking 展开修复**（2026-12-26）空内容原先是静态行。现在可先展开等待文字，完成后显示实际返回的正文或摘要、缺失提示及后续工具顺序。用 `scripts/verify-chat-timeline.mjs` 离线回放四端样本，三种视图 × 两种尺寸共 24 组及流式更新自检通过。未新增在线调用或正式验收。

- [~] **群聊上下文与状态** 已修复右上角面板，群聊按发言人分配共享空间。四 CLI 实测、116 项定向和 8 组窗口检查通过。按要求停止全量回归与独立复验，未归档。

- [x] **群聊与子对话** 当前模型主持跨 CLI 讨论，公开文字限量共享，同项目子对话能独立续聊和回信。四 CLI 真实测试通过，独立验收 9/9、设计约束 4/4。[使用说明](changes/archive/2026/chg-20261224-group-threads/view.html) · [验收记录](changes/archive/2026/chg-20261224-group-threads/verification.md)

- [x] **旁聊和线程协作** 可选文后换 CLI 追问、追加草稿或转正式对话，支持跨项目传信、授权求助与自主讨论。独立验收 7/7，设计约束 4/4。[用法](changes/archive/2026/chg-20261224-thread-collaboration/view.html) · [四工具实测与验收](changes/archive/2026/chg-20261224-thread-collaboration/verification.md)

- [x] Claude Code、Codex、DeepSeek Harness 和 agy 已实跑，支持分段思考、工具结果和子代理独立输出。独立复验 6/6 通过。[四端截图](changes/archive/2026/chg-20261224-chat-timeline/view.html) · [验收记录](changes/archive/2026/chg-20261224-chat-timeline/verification.md)

## 三工具共享个人模型

- [x] Claude Code、Codex 和 DeepSeek Harness 共用个人模型，保留工具自带来源。独立复验 7/7 通过。[界面与用法](changes/archive/2026/chg-20261224-shared-models/view.html) · [验收记录](changes/archive/2026/chg-20261224-shared-models/verification.md)

## §2 多模态开发任务

- [x] AgentOS 已接入 OmniUI SDK 0.3.0。录音开始时绑定界面，换页或重排后不沿用旧目标。确认复核模型、技能及服务配置，旧回执不覆盖新操作。独立正式复验 10 项通过，540 句无新增退化。[升级说明](changes/archive/2026/chg-20261222-omni-sdk-030/view.html) · [验收记录](changes/archive/2026/chg-20261222-omni-sdk-030/verification.md)

- [x] AgentOS 已接入 OmniUI SDK 0.2.0，模型只提议，主窗口核对目标并执行。独立验收 10 项通过，540 句回放符合原预期，含 35 句已知能力缺口。[升级说明](changes/archive/2026/chg-20261218-omni-sdk/view.html) · [独立验收](changes/archive/2026/chg-20261218-omni-sdk/verification.md)

### 2.1 P0｜omni-ui 多模态融合与语音控制主窗口

> 验收契约 → `prd/multimodal-voice-control/acceptance.md`
> 现行接入与核验 → [多模态技术说明](prd/multimodal-voice-control/technical.md)
> 依赖方式：安装 npm 包 `@xue160709/omni-ui-core` / `@xue160709/omni-ui-react` / `@xue160709/omni-ui-shadcn`（锁定 `0.3.0`），**不在本仓库重写运行时**。

**阶段 A｜omni-ui 运行时接入主窗口（约 2–3 天）**

- [x] 安装依赖：`npm install --save-exact @xue160709/omni-ui-core@0.3.0 @xue160709/omni-ui-react@0.3.0 @xue160709/omni-ui-shadcn@0.3.0`；入口引入 `@xue160709/omni-ui-react/styles.css`（shadcn 包为 registry 源码，运行时可选，按用户要求一并安装）。
- [x] 在 `src/main.tsx` / `AppShell` 外层挂 `MultimodalProvider`，配置 `defineMultimodalConfig`（本地规则 resolver 先行）。
- [x] 用 `MultimodalPage` 标注主要页面：项目首页、Chat 会话页、全局设置页。
- [x] 用 `MultimodalGroup` 标注首批实体：侧栏项目列表项（entity `project`）、会话列表项（entity `thread`）、项目首页任务卡（entity `task-card`）。
- [x] 用 `useInteractionNode` / `useInteractionObject` 为高价值控件补显式语义：侧栏导航/项目/对话/Skill 控件、工作区文件面板、Composer 输入/发送/模型/权限/语音、项目首页卡片与 Skill 卡片；语义 label/alias 走 i18n。
- [x] `defineAction` + `useActionExecutor` 注册首批低风险 action：`project.switch`、`thread.new`、`settings.open`、`composer.setText`、`composer.send`。
- [x] 用独立命令窗口打通「文本命令 → 规则解析 → executor 执行」全链路；主窗口只保留 headless executor，不覆盖 Composer。
- [x] 大 DOM 快照性能实测：在真实项目工作区连续输入/切换页面，确认 Provider 重渲染与快照重建次数符合 omni-ui benchmark 口径。

**阶段 B｜LLM 意图识别（走 Claude Agent SDK，约 1–1.5 天）**

- [x] 主进程通过 `desktop:omni-intent:resolve` 只接受主窗口当前请求的一次查询。模型接收本轮允许的界面信息，已存密钥留在主进程。
- [x] 意图识别 query 隔离：不挂 MCP server、文件、Bash 等任何业务工具，最大 turn 数为 1，模型只能返回意图 JSON，无副作用。
- [x] 主窗口本地规则优先。未命中的命令通过 `useAiBridge` 接收模型提议，业务核对对象、参数和确认后执行。
- [x] 意图识别只记录来源、模型、输入长度和摘要、耗时、结果类别。凭据、原话和服务端原始错误不进入意图日志。
- [x] 模型未配置或请求失败时提示原因，用户可重试。本地规则可单独使用，失败的请求不会自动重发。

**阶段 C｜语音输入悬浮窗（约 3–4 天，难点）**

- [x] 新建语音命令窗（Voice Command Window）：无边框、置顶、小面板、不抢主窗口焦点的第二个 `BrowserWindow`，独立 HTML 入口（vite 多页）。
- [x] 默认 Option+Space 唤起或隐藏悬浮窗，可在设置选择四种按键组合。新注册失败时保留原快捷键，托盘仍可进入。
- [x] 改造 `MacSpeechRecognitionService` 支持多窗口事件路由：语音会话由悬浮窗发起时，partial/final/status/error 事件发往悬浮窗，不再单播主窗口；与 Composer 语音输入互斥（同一时间仅一个消费者）。
- [x] 悬浮窗 UI（参考苹果听写）：手动点击开始/停止录音按钮、partial 实时文字、可编辑的 final 文本、提交按钮、执行状态回显（成功 / 失败 / 需澄清 / 需确认）。
- [x] 悬浮窗一次提交一个请求。主进程按窗口和编号校验，主窗口 `VoiceCommandSession` 处理规则、候选、确认和回执。等待执行超时会提示先核对，禁止自动重发。
- [x] 权限与错误路径：麦克风/语音权限拒绝时悬浮窗展示恢复提示；helper 进程退出时状态落回 idle 并可重试。

**阶段 D｜命令面扩展与安全交互（约 2–3 天）**

- [x] 扩展 action 覆盖：任务卡操作（打开/刷新）、模型切换（`model.switch`）、MCP server 项目开关（`mcp.toggle`）、侧栏/面板显隐、会话归档/置顶。
- [x] 补齐语音/文本命令映射：主页面/文档页、设置分类、全局搜索范围、侧栏/文件面板、Agent 状态、项目/会话置顶、会话切换、任务卡刷新、项目技能运行等，修复规则解析后没有可执行 action 的路径。
- [x] 读取当前 UI 数据（`settings.describe` 首批）：命令窗口能回答设置 · 模型里的模型厂商数量、名称、当前请求模型和 API Key 配置状态，也能回答“还有多少控件没接入 omni”的静态覆盖统计；模型设置页、搜索、Transcript、项目首页、Composer、状态弹窗、文件面板、设置/开发者/更新页等原生控件已接入显式 omni 语义，API Key / Token / MCP headers/env 等敏感字段仅标记敏感不暴露明文；`project-verify` 已通过（2026-07-05），见本模块验收契约。
- [x] 打开电脑应用（`system.openApp`）：主进程新增参数化 `open -a` IPC（spawn 参数数组，禁止 shell 拼接）；应用不存在时回显「未找到应用」；覆盖应用名注入防护单测。
- [ ] 打开网页（`system.openUrl`）：语音/文本命令「打开 Google 页面」优先由本地安全规则解析为网页 action，再经默认浏览器打开网页，不再误判为本机应用，也不依赖 live Provider；`project-verify` 已覆盖 2 个新增场景，其中非法 URL 拦截 ✅，真实打开 Google 页面仍因默认浏览器副作用标 ⚠️ 跳过，待用户本机 GUI 复验后打勾。
- [x] 归档对话、切换模型、运行技能和开关服务在命令窗先确认。选择或确认时再核对同一对象和上下文。导航、置顶等按动作策略处理。
- [x] 多候选澄清：解析出多个假设时在悬浮窗列出候选让用户点选。
- [x] `OmniDevTools` 仅开发环境可用，按 Ctrl / Command + Shift + O 开关。

**阶段 E｜验收与证据（约 1–2 天）**

- [x] 为 `multimodal-voice-control` 全部场景补稳定 selector 与自动化/人工验收路径。
- [x] 语音链路（依赖真实 macOS 权限）沉淀人工验收步骤；文本/LLM 链路沉淀可复现自动化测试。
- [x] 为剩余 9 个 manual-only 场景补 readiness 门禁：`npm run audit:omni-manual-readiness` 检查 acceptance 跳过状态、人工步骤、`TESTING_CHECKLIST.md` 行与源码支撑，防止人工项被误当成控件缺口。
- [x] 正式验收：按 `project-verify` 回写状态戳，同步本节 checkbox（2026-07-05：22 个场景中 16 ✅ / 6 ⚠️，详见 `TESTING_CHECKLIST.md`）。

### 2.2 P0｜命令窗口命令 + 聊天混合入口

> 验收契约 → `prd/multimodal-voice-control/acceptance.md`

- [x] 支持自动、命令和聊天模式。自动模式区分应用操作、需要交给当前聊天的任务和问答。任务和问答只提示投递结果，授权、执行及回答在主窗口查看。
  - 验收：2026-07-05，`project-verify` 已回写新增 4 个场景状态戳；`npm run audit:voice-command-bdd` 覆盖 50/50 条 BDD（18 command / 30 agent_task / 2 answer）。

### 2.2.1 第一阶段可靠性修复与口语检查

- [x] 2026-12-18 完成 [revision 1 的 11 个验收场景](changes/archive/2026/chg-20261217-voice-reliability/ExampleMapping.md)。独立验收副本 `d3fc34d1aa8e1da672c0c96af1a4d29f6d6159b7` 全部通过后归档。生产、开发开关双窗各 16 组，额外补验 3 组。见 [验收、版本和风险](changes/archive/2026/chg-20261217-voice-reliability/verification.md)。
- [x] `npm run audit:voice-phrases -- --write-report` 覆盖 50 句原始输入和 490 句扩展输入。267 句本地动作，46 句确认，6 句选择，58 句任务和 35 句问答转交，93 句安全拒绝，35 句暴露 [10 类能力缺口](changes/archive/2026/chg-20261217-voice-reliability/voice-gaps.md)。构造样例的预期偏差为 0。
- [ ] 保留原模块的 6 项真实环境验证，按 [原有步骤](prd/multimodal-voice-control/acceptance.md) 核对在线模型、真实录音、权限拒绝、助手恢复、打开应用与默认浏览器。系统快捷键的真实注册和冲突效果也待真机检查。旧场景与本次离线验证分开记录。

### 2.3 遗留正式验收收口（沿自旧 §14）

- [ ] 人工确认 close-to-tray：真实 Electron 托盘与窗口关闭事件下，关闭主窗口应隐藏到托盘且可恢复窗口。
- [ ] 人工确认 macOS 语音授权成功：真实授权后 Composer 语音输入把 partial/final 写入当前选区 draft range。
- [ ] 人工确认 macOS 语音权限拒绝：系统权限拒绝时页面展示恢复提示，主进程语音状态落到 error。
  - 验收契约 → `prd/desktop-shell-settings-release/acceptance.md`（3 个 ⚠️ 场景）

## §3 交互流程（语音命令窗）

```text
全局快捷键 / 托盘
  -> 语音命令悬浮窗（置顶、不抢焦点）
  -> [模式] 自动 / 命令 / 聊天
  -> [点击开始] Apple Speech helper 录音
  -> partial 实时上屏（可随时点击停止）
  -> [点击停止] final 文本可编辑
  -> [点击提交] IPC -> 主窗口混合路由
  -> 自动模式：AgentOS 内部命令走 omni runtime；系统级任务走当前 Chat 的 Claude Agent SDK；问答/总结/解释走当前 Chat
  -> 命令模式：强制走规则 resolver + LLM resolver（主进程 Claude Agent SDK 一次性 query）融合
  -> 聊天模式：跳过命令解析，直接提交当前 Chat
  -> 低风险：直接执行主窗口 action，悬浮窗回显“已执行”
  -> 系统级：除已知安全本地规则外，交给当前 Chat 的 Claude Agent SDK 并复用权限模式
  -> 多候选：悬浮窗列出候选点选
  -> 需确认的动作：展示操作与对象，复核未变后执行
  -> 失败/无法识别：悬浮窗提示原因与建议说法
```

## §4 架构决策要点

- omni-ui 以 npm 依赖接入，不 fork、不复制源码进本仓库；升级走版本号。
- 模型永远不直接调用业务代码：omni-ui 只提议命令，所有 executor 由 AgentOS 页面注册并持有。
- LLM 意图识别走 Claude Agent SDK：主进程一次性 query、不挂任何业务工具（无 MCP/文件/Bash），复用模型设置 active Provider。已保存凭据只在主进程使用，渲染端经 Desktop Seam IPC 调用。
- 开放名词系统命令中，`Google/谷歌` 等已知安全网页可走窄范围本地 rules；任意应用名与其它开放网页名不配置泛化本地短语 rules，只保留 allowlisted `system.openApp` / `system.openUrl` executor 和安全校验，意图理解交给 Claude Agent SDK。
- 系统级 action 目前仅覆盖打开本机应用与打开明确网页：`system.openApp` 在主进程参数化 `open -a`，禁止任意 shell 命令执行；`system.openUrl` 复用 `desktop.openExternal`，只允许 HTTP/HTTPS 网页。
- 命令窗口的自动路由可以直接处理 AgentOS 内部命令、明确网址和已知安全网页规则。macOS 设置深链、窗口/音量/截图/文件夹/开放网页搜索等系统级长尾任务不在本地继续硬编码，发送到当前 Chat 的 Claude Agent SDK，由既有权限模式和工具审查兜底。
- 语音识别复用现有 Swift Apple Speech helper（NDJSON/unix socket），不引入 Web Speech API。
- 悬浮窗与主窗口通过主进程中转 utterance / 结果事件；主窗口是唯一的命令执行方。

## §10 Backlog（暂不排期）

- 手机语音遥控：经 PeerJS 把手机端语音/文本命令接入同一 omni-ui 命令链（见 `prd/mobile-peerjs-remote.md` 草案）。
- 全页面点击式 Playwright/Electron GUI 脚本补齐（项目首页、Composer、Agent 设置、Home Plugin 卡片、任务卡、设置页、更新页）。
- 交互流程专项 E2E：Composer 语音 start/partial/final/error/cancel/submit、权限弹窗、Generative UI 沙箱、late async event 隔离的可重复证据。
- 测试补齐：`agent-mode-files` fixture、真实 Home Plugin action 回归、`task-home-plugin-manager` 专项单测、真实 release/updater smoke、真实 MCP server 进程/网络连通。
- golden fixtures 异常/边界场景扩充，并把「正常 + 异常路径」从文档规范升级为脚本门禁（沿自旧 §13）。
- 独立命令窗口体验增强：若真实语音链路验证成功，继续评估是否增加可配置快捷键、窗口尺寸记忆和更接近 Composer 的附件/上下文提示。
- 常用系统级语音命令复验：基于 `prd/multimodal-voice-control/voice-command-bdd.md`，对 macOS 设置深链、Safari/百度、常用 macOS 应用、截图/音量/专注模式/窗口/文件夹快捷入口做真实 GUI smoke；默认不再补成本地硬编码规则，除非后续确认某个高频命令值得进入 allowlist。

## 产品发现记录

### 2026-07-05

- 想法：把 omni-ui（github.com/xue160709/omni-ui，npm `@xue160709/omni-ui-*` 0.1.0）完全融合进 AgentOS；新增苹果听写风格语音悬浮窗，语音 → LLM 意图识别 → 操控主窗口。
- 决策：意图识别复用模型设置 Provider（主进程代理）；命令面尽量全（导航/会话/Composer/任务卡/模型/MCP）；悬浮窗手动点击开始/结束/提交；TODO 重整为产品 backlog。
- 结论：进 §2.1，新建 `prd/multimodal-voice-control/` 模块与验收契约；融合设计写入 `docs/omni-ui-integration.md`。
- 下步：`project-iterate` 按阶段 A 开始实现。
- 增量（同日）：意图识别从直调 Messages API 改为走 Claude Agent SDK 一次性 query（不挂业务工具）；新增「打开电脑应用」usecase（参数化 `open -a` + 注入防护），契约已 sync 3 个场景。
- 增量（同日）：确认命令窗口升级为「自动 / 命令 / 聊天」混合入口；AgentOS 内部命令直接执行，系统级长尾任务交给当前 Chat 的 Claude Agent SDK，普通问题与总结解释返回内容。`voice-command-bdd.md` 已按直接执行 / SDK 执行 / 返回内容分级。

## 验证记录

### 2026-12-18

- 多模态第一阶段已完成独立正式验收和归档。固定版本、命令、风险、截图和能力缺口按 [§2.2.1 的验收记录](changes/archive/2026/chg-20261217-voice-reliability/verification.md) 查阅。历史快照记录保持原样。

### 2026-07-05

- 本轮：TODO 重整为产品 backlog；新建 `prd/multimodal-voice-control/acceptance.md` 与 `docs/omni-ui-integration.md`；未写业务代码。
- 验证类别：Codex 自检（文档/契约规划）。
- 本轮：实现 `multimodal-voice-control` 首版，包括 omni-ui 运行时接入、独立命令窗口、Claude Agent SDK intent IPC、语音命令悬浮窗、speech 多窗口路由、`system.openApp` 与安全/确认/澄清 UI。
- 本轮修复：移除主窗口底部 omni 命令覆盖层，改为主窗口 headless executor + 独立可移动命令窗口；同时为 omni-ui `div[data-mm-root]` / `MultimodalPage` 补齐主窗口高度链与 `display: contents` 布局防护，恢复 Composer 可见性和底部滚动/点击区域。
- 验证类别：正式验收（project-verify）。`npm run typecheck` ✅；`npm run test:electron` ✅（83/83）；`npm run build` ✅（生成 `dist/voice.html`、macOS app/dmg/zip；notarization 因未配置选项按预期跳过）。`prd/multimodal-voice-control/acceptance.md` 已回写 13 ✅ / 5 ⚠️。
- 本轮修复：语音命令「打开 Google 页面」新增 `system.openUrl`，经默认浏览器打开 `https://www.google.com`，避免落入 `system.openApp` 的「未找到应用 Google」路径；语音窗口输入区复用主 Composer 面板样式与按钮结构。后续 `project-verify` 已覆盖 2 个新增场景：非法 URL ✅，真实打开 Google 页面因 live Provider + 默认浏览器副作用 ⚠️。
- 验证类别：Codex 自检。`npm run typecheck` ✅；`node --test electron/omni-intent-voice.test.mjs` ✅（5/5）；`npm run test:electron` ✅（84/84）；`npx vite build --mode test` ✅（生成 `dist/voice.html`，有既有大 chunk 提示）；`git diff --check` ✅（仅提示 `vite.config.ts` 既有 CRLF/LF 转换）。
- 本轮修复：补齐命令窗口对主页面/文档页、设置分类、全局搜索范围、侧栏/文件面板、Agent 状态、项目/会话置顶、会话切换、任务卡刷新和项目技能运行的语音/文本命令映射；为 page.current 的全局 action 补可执行挂载，并把 `Resolved interaction has no executable action.` 映射为可本地化提示。
- 验证类别：Codex 自检。`bash .codex/scripts/check-acceptance.sh multimodal-voice-control` ✅；`npm run typecheck` ✅；`node --test electron/omni-intent-voice.test.mjs` ✅（6/6）；`npm run test:electron` ✅（85/85）；`git diff --check` ✅。
- 本轮调整：移除 `system.openApp` / `system.openUrl` 的泛化本地短语 rules 与 local fast path，开放名词的「打开 xxx 应用 / 打开 xxx 页面」统一交给 Claude Agent SDK resolver 产出结构化 action；本地只保留安全 executor、allowlist、URL 规范化和 `open -a` 注入防护。
- 本轮修复：命令窗口运行时回显与错误提示改为 `multimodal.*` i18n key，补齐 zh/en 文案；本地规则补英文 alias（如 `open docs`、`open search settings`、`collapse sidebar`、`run {skillName} skill`）；新增 `semantic-controls` 语义辅助层，并为侧栏、工作区文件面板、Composer、项目首页/任务/Skill 卡片补 `useInteractionNode` / `useInteractionObject` 显式语义；语义 label/alias 使用 `omni.*` zh/en i18n key；补 `ProjectHomeSurface` 漏导入的 `useInteractionObject`，恢复 typecheck。
- 验证类别：Codex 自检。`bash .codex/scripts/check-acceptance.sh multimodal-voice-control` ✅；locale key 对齐检查 ✅；`npm run typecheck` ✅；`node --test electron/omni-intent-voice.test.mjs` ✅（7/7）；`npm run test:electron` ✅（86/86）；`git diff --check` ✅。
- 本轮修复：命令窗口提交「打开google」后出现「没有通过硬性校验的候选目标」；根因是 SDK JSON 选中了 `system.openUrl` 这类 page 级 action，但没有稳定绑定当前 page target，fusion 把 `google` 当成候选 UI 目标后被 hard validation 拦截。已在 SDK prompt 与 renderer 规范化层补齐 page action target，不新增本地短语 rules。后续正式验收已覆盖安全 executor；真实打开 Google 页面保留 live Provider / GUI 人工复验。
- 验证类别：Codex 自检。`npm run typecheck` ✅；`node --test electron/omni-intent-voice.test.mjs` ✅（7/7）；`npm run test:electron` ✅（86/86）；`bash .codex/scripts/check-acceptance.sh multimodal-voice-control` ✅；`git diff --check` ✅。
- 本轮修复：命令窗口询问「现在模型设置页面有几个模型厂商」时无法读取设置页数据、提示需要选择目标；已新增 `settings.describe` 读类 action，模型设置页注册 provider/字段/模型映射/关键按钮的 omni 显式语义，非敏感字段可读，API Key 仅暴露已设置/未设置状态。覆盖率粗略审计：全仓库交互控件约 181 个、显式语义/安全值暴露 74 处；模型设置页从 50/0 的显式语义缺口降到 41/22，剩余主要是全局 MCP/Search/弹窗动作和其它页面深层控件。
- 验证类别：Codex 自检。`bash .codex/scripts/check-acceptance.sh multimodal-voice-control` ✅；`npm run typecheck` ✅；`node --test electron/omni-intent-voice.test.mjs` ✅（7/7）；`npm run test:electron` ✅（86/86）；`git diff --check` ✅。新增读取设置页安全摘要场景已写入 `prd/multimodal-voice-control/acceptance.md`，后续已由 `project-verify` 正式验收通过。
- 本轮修复：命令窗口询问「现在设置了多少模型厂商」时被设置/模型目标候选抢走、提示需要选择目标；已将 `settings.describe` 读类规则前移到设置打开规则之前，并补齐「设置了多少 / 配置了几个 / 有哪些模型厂商」等表达。继续补齐搜索、Transcript、项目首页、弹窗、Composer、状态、文件面板、设置页、更新页和开发者页等控件的 `data-mm-*` 显式语义/安全值暴露；敏感字段只标记 `data-mm-sensitive`。启发式静态审计：原生 `<button|input|select|textarea>` 控件 167/167 有显式语义覆盖，粗略缺口 0。
- 验证类别：Codex 自检。`node --test electron/omni-intent-voice.test.mjs` ✅（8/8）；`npm run typecheck` ✅；`npm run test:electron` ✅（87/87）；原生控件 omni 语义静态审计 ✅（167/167，rough gap 0）。新增/扩展读取设置页安全摘要场景后续已由 `project-verify` 正式验收通过。
- 本轮正式验收：`settings.describe` 设置页安全摘要场景 ✅；`system.openUrl` 非法 URL 拦截场景 ✅；真实「打开 Google 页面」场景 ⚠️ 跳过（需 live Provider + 默认浏览器副作用，本机 GUI 复验）。正式验收中补齐 Composer 上下文入口与项目首页卡片排序按钮的 `data-mm-*` 标签；TypeScript AST 审计覆盖 166/166 个原生 `<button|input|select|textarea>` 控件，gap 0。
- 验证类别：正式验收（project-verify）。`node --test electron/omni-intent-voice.test.mjs` ✅（8/8）；`npm run typecheck` ✅；`npm run test:electron` ✅（87/87）；`bash .codex/scripts/check-acceptance.sh multimodal-voice-control` ✅；TypeScript AST 控件审计 ✅（166/166，gap 0）。证据已写入 `TESTING_CHECKLIST.md` 与 `test-results/multimodal-voice-control-verification.md`。
- 本轮补证据：将 SDK system action 的 page target 规范化逻辑抽出为 `src/multimodal/intent-normalizer.ts`，新增可执行单测证明 SDK 返回 `system.openUrl` / `system.openApp` 时会绑定当前 page target，避免把 Google/Safari 当 UI 目标。
- 验证类别：Codex 自检。`node --test electron/omni-intent-voice.test.mjs` ✅（9/9）；`npm run typecheck` ✅；`npm run test:electron` ✅（88/88）。
- 本轮接入收口：把 omni 控件审计从主要组件清单扩到全 `src/**/*.tsx`，补齐独立语音命令窗口（关闭、命令输入、录音、清空、提交、确认/取消、澄清候选）和侧栏上下文菜单的 `data-mm-*` 语义标签；新增全 TSX 原生控件 AST 门禁。
- 验证类别：Codex 自检。全 TSX AST 控件审计 ✅（35 个 TSX 文件，176/176，gap 0）；`node --test electron/omni-intent-voice.test.mjs` ✅（10/10）；`npm run typecheck` ✅；`npm run test:electron` ✅（89/89）。
- 本轮接入收口：继续覆盖非原生交互元素，补齐 API Key 获取链接、关于页邮箱/GitHub 链接、侧栏 resize separator、TODO 卡片、file diff summary 与 Agent 状态详情 summary 的 `data-mm-*` 语义；新增自定义交互控件 AST 门禁。
- 验证类别：Codex 自检。非原生交互 AST 审计 ✅（35 个 TSX 文件，52/52，gap 0）；`node --test electron/omni-intent-voice.test.mjs` ✅（11/11）；`npm run typecheck` ✅；`npm run test:electron` ✅（90/90）。
- 本轮补证据：抽出 `src/voice-state.ts` 语音悬浮窗纯状态机，自动化覆盖 final 文本优先提交、`speech_denied` 权限恢复提示、`helper_exited` 错误可重试状态和过期执行结果隔离；真实 macOS 权限、全局快捷键、speech helper 进程与 GUI 回显仍保留人工复验。
- 验证类别：Codex 自检。`node --test electron/omni-intent-voice.test.mjs` ✅（12/12）；`npm run typecheck` ✅；`npm run test:electron` ✅（91/91）。
- 本轮接入收口：新增 `settings.describe.controls` 读类命令，命令窗口可回答「还有多少控件没有实现 / 多少控件没接入 omni」，回显静态缺口、原生/非原生覆盖数、当前页面对象数，并明确 manual-only 项不是控件缺口；抽出 `electron/omni-control-audit.mjs` 和 `src/multimodal/settings-describe.ts`，`coverage-summary` 数字由同一 AST 审计 helper 对账测试守住，模型设置/控件摘要由纯函数单测直接执行验证。
- 验证类别：Codex 自检。`node --test electron/omni-intent-voice.test.mjs` ✅（14/14）；`npm run audit:omni-controls` ✅（missing 0）；`npm run typecheck` ✅；`npm run test:electron` ✅（93/93）。
- 本轮补证据：新增 `electron/omni-rule-audit.mjs` 和 `npm run audit:omni-rules`，直接导入当前 `agentOsMultimodalConfig.rules` 并用 omni-ui `createConfiguredRuleResolver` 实跑 7 个关键问句，证明「现在设置了多少模型厂商」「还有多少控件没有实现」命中 `settings.describe`；`Google/谷歌` 已知安全网页命中窄范围 `system.openUrl` 规则，而「打开 Safari」不会被本地规则误吃，仍交给 SDK 安全解析。
- 验证类别：Codex 自检。`npm run audit:omni-rules` ✅（7/7）；`node --test electron/omni-intent-voice.test.mjs` ✅（15/15）；`npm run audit:omni-controls` ✅（missing 0）；`npm run typecheck` ✅；`npm run test:electron` ✅（94/94）。
- 本轮补证据：抽出 `src/multimodal/voice-result.ts`，让命令提交结果到悬浮窗回显的映射可单测；新增断言证明 `settings.describe` 的模型厂商摘要和控件覆盖摘要会作为 `voice-window-result` 消息返回，不只停留在 action execution 的 reason/data。
- 验证类别：Codex 自检。`node --test electron/omni-intent-voice.test.mjs` ✅（15/15）；`npm run typecheck` ✅。
- 本轮补证据：新增 `electron/omni-answer-audit.mjs` 与 `npm run audit:omni-answers`，把规则解析、`settings.describe` 读快照和 `voice-result` 回显映射串成一条可运行审计链；覆盖模型厂商、控件接入统计和当前页面摘要 3 类问答，并校验不泄露 API Key 明文。
- 验证类别：Codex 自检。`npm run audit:omni-answers` ✅（3/3）；`node --test electron/omni-intent-voice.test.mjs` ✅（16/16）；`npm run typecheck` ✅。
- 本轮补证据：新增 `electron/omni-manual-readiness-audit.mjs` 与 `npm run audit:omni-manual-readiness`，把剩余 9 个 manual-only 场景的 acceptance 跳过状态、人工验证步骤、全量清单行和源码支撑做成门禁；同时显式处理 `helper_exited`，避免 helper 异常退出沿用旧权限提示。
- 验证类别：Codex 自检。`npm run audit:omni-manual-readiness` ✅（9/9）；`node --test electron/omni-intent-voice.test.mjs` ✅（17/17）；`npm run audit:omni-controls` ✅（missing 0）；`npm run audit:omni-rules` ✅（7/7）；`npm run audit:omni-answers` ✅（3/3）；`npm run typecheck` ✅；`npm run test:electron` ✅（96/96）。
- 本轮修复：真实 dev 启动时观察到「打开 Google 页面」仍会进入 live SDK 解析并在 Provider 超时后失败；已给 Google/谷歌这类已知安全网页增加窄范围本地 `system.openUrl` 规则，避免典型网页命令依赖模型可用性，任意应用名与其它开放网页名仍走 SDK。
- 验证类别：Codex 自检。`npm run audit:omni-rules` ✅（7/7，Google resolved、Safari not_found）；`node --test electron/omni-intent-voice.test.mjs` ✅（17/17）；`npm run audit:omni-answers` ✅（3/3）；`npm run audit:omni-manual-readiness` ✅（9/9）；`npm run typecheck` ✅。
- 本轮接入：命令窗口升级为「自动 / 命令 / 聊天」混合入口；自动模式下 AgentOS 内部命令直接执行，macOS 设置/截图/音量/窗口/文件夹/开放网页搜索等系统级长尾任务提交到当前 Chat 的 Claude Agent SDK，普通问题/总结/解释提交到当前 Chat 返回内容；`voice-command-bdd.md` 已按直接执行 / SDK 执行 / 返回内容分级。
- 验证类别：Codex 自检。`npm run typecheck` ✅；`npm run audit:omni-rules` ✅（8/8）；`npm run audit:omni-answers` ✅（3/3）；`npm run audit:omni-controls` ✅（native 177/177，custom 52/52，missing 0）；`node --test electron/omni-intent-voice.test.mjs` ✅（18/18）；`npm run test:electron` ✅（97/97）；`git diff --check` ✅。
- 本轮正式验收：命令窗口命令 + 聊天混合入口新增 4 个场景 ✅；新增 `npm run audit:voice-command-bdd`，直接解析 `voice-command-bdd.md` 的 50 条命令并验证自动路由，修正「关闭当前窗口」误判为内部命令的问题。
- 验证类别：正式验收（project-verify）。`npm run audit:voice-command-bdd` ✅（50/50，18 command / 30 agent_task / 2 answer）；`node --test electron/omni-intent-voice.test.mjs` ✅（18/18）；`npm run test:electron` ✅（97/97）；`npm run audit:omni-rules` ✅（8/8）；`npm run audit:omni-answers` ✅（3/3）；`npm run audit:omni-controls` ✅（native 177/177，custom 52/52，missing 0）；`npm run typecheck` ✅；`git diff --check` ✅。
- 2026-07-07：本轮调整命令窗口视觉材质：独立命令窗口优先使用 macOS `vibrancy: 'hud'` 与 Windows `backgroundMaterial: 'acrylic'`，渲染层改为透明玻璃表面与半透明控件兜底；仅改变外观材质，不改 §2 功能完成状态。
- 验证类别：Codex 自检。`npm run typecheck` ✅；`node --test electron/omni-intent-voice.test.mjs` ✅（18/18）；`git diff --check` ✅。

## 项目聊天与工作台任务

- [~] **工作台新手流程 P0 / P1**（2026-12-24）｜添加与信任、点击即打开、故障恢复与 AI 修改、后台提示、更新失败保留可用版本均已实现。V2 开发自检通过 301 项测试、18 条桌面场景和 4 项最小窗口检查。文件选择和 AI 使用测试替身，真实新手试用及独立验收未执行。[体验与验证](changes/active/chg-20260818-agent-command-channel/view.html) · [R6 清单](changes/active/chg-20260818-agent-command-channel/TODO.md)

- [~] 全局设置 → 常规 → 侧边栏增加「显示工作台」，默认开启。类型检查和隔离 Electron 窗口自检通过，重新加载后保留开关状态，重新开启可见原工作台标签。

> 继续开发入口。产品验收契约只在对应 `prd/<module>/acceptance.md` 定义；TODO 不复制 GWT 场景，也不因代码自检自动勾选。
>
> 勾选图例：`[x]` 已完成且有证据；`[~]` 实现已落盘并通过自动化检查，仅卡在正式验收证据，**不是待开工**；`[ ]` 未开工或未决。

## 新发现

- [x] **输入框与 Runtime 权限**（2026-12-24）｜收纳 CLI、模型和思考强度。权限常用三档，保留高级选项。主窗口支持跨项目和本机 CLI 对话引用，独立窗口保留原作用域。四个 CLI 的 `/compact` 均完成真实压缩续聊。757 项回归通过，权限按协议自检，未做独立正式验收。[实测界面](changes/archive/2026/chg-20261224-composer-runtime/view.html) · [验证记录](changes/archive/2026/chg-20261224-composer-runtime/verification.md)

- [~] 唯一工作台的「关闭工作台」点击失效（2026-12-24）｜侧栏菜单覆盖窗口拖拽区，已将菜单整体设为 no-drag。Vite 构建及 window-chrome、desktop-seam、chat-workspace-store 共 38 项测试通过。隔离 Electron 验证右键与「…」菜单的计算样式，从「…」点击后界面与主进程均为 0 个工作台。自动点击绕过系统拖拽判定，已安装应用的原生鼠标操作待复核。

- [~] Runtime 开发窗口销毁异常（2026-11-18）｜清理时改用预存的窗口内容 ID，避免访问已销毁的 BrowserWindow；窗口生命周期回归及相关自动化测试通过，原项目的真实桌面点击路径尚待复核。截图中的“缺少 package.json”原因尚未确认，当前该文件存在。

- [~] 数据卡片 Skill 加载（2026-11-18）｜修正内置 `a2ui-project-home-panel` 扫描和打包路径，外部项目自动发现与展开测试通过；已配置打包为外部资源，实际安装包和桌面 Agent 运行仍待复核。

- [~] 数据卡片创建消息发送（2026-11-18）｜修正项目 Chat 服务开启时误创建旧式会话，改由服务创建并保留卡片生成模式；typecheck、相关 broker 与 IPC 测试 57/57 通过。真实桌面从添加卡片到 Agent 生成卡片的流程仍待复核。

- [x] 网站连接设置页优化（2026-12-24，开发自检）｜补齐首次连接引导、网站和项目核对、配对确认、打开项目对话、断开确认与失败重试。修复项目对话关闭时访问已销毁窗口的异常。覆盖 `ATDD-PAIR-201/202/203`、`ATDD-UX-201` 和 `ATDD-A11Y-201` 的网站连接场景，保留原授权、回执和已有对话。基于 `1493afc` 加本次改动，`npm run typecheck`、Vite 构建、`npm run test:electron`（631/631）、`electron scripts/verify-voice-window.cjs --website-bindings`（10/10）及 Markdown Reader 本地配对联调（4/4）均退出 0。本地差异、截图和日志在 `test-results/website-connections/`，未签发整包验收。
  - [ ] 现行回执包含会话编号、任务进度和回复内容，与 Revision 2 早期约定有差异。界面已按实际行为告知，协议与文档仍待单独核对。

## 1. 项目聊天与工作台变更

### 1.1 Agent 指令通道与独立项目 Chat 窗口（Revision 2）— 实现已落盘，缺陷收口中

- **Change**：[`chg-20260818-agent-command-channel`](changes/active/chg-20260818-agent-command-channel/proposal.md)
- **产品规格**：[`design.md`](changes/active/chg-20260818-agent-command-channel/design.md)
- **技术规格**：[`technical.md`](changes/active/chg-20260818-agent-command-channel/technical.md)
- **网站协议**：[`protocol-v1.md`](changes/active/chg-20260818-agent-command-channel/protocol-v1.md)
- **验收计划**：[`acceptance.md`](changes/active/chg-20260818-agent-command-channel/acceptance.md)；正式 GWT 唯一事实源为 [`prd/chat-agent-runtime/acceptance.md`](prd/chat-agent-runtime/acceptance.md)
- **Terra 执行入口**：[`work-orders/README.md`](changes/active/chg-20260818-agent-command-channel/work-orders/README.md)
- **当前状态**（2026-08-29 由 `BUG-AUDIT-WS-02` 按事实更新）：M0 全部、M1、M1a、M2 与 M3-01 均已实现并关单，feature flag `AGENTOS_PROJECT_CHAT_BROKER_V2` **默认开启**（`0` 为回滚逃生口）。权限 v1 为 app-global、Main 权威。
- **阻塞项**：`M0-05` 是一次半迁移——thread 事实迁给 Main 并关闭 renderer durable writer，但 project/sidebar/view 事实仍留在 renderer。由此产生 P0：broker 默认开启下**新建项目既不落盘也不可用**；项目移除/重定位/置顶/排序不落盘（含路径丢失恢复流程）；侧边栏归档/置顶不落盘并被 snapshot 回滚；归档运行中会话的文案/实现/broker 合同三方不一致。**M0 Gate 视为未通过**，直到 `FIX-WS-01`、`FIX-CHAT-01` 完成。

#### M0：必须串行，先建立共享 Chat 事实源

- [x] `M0-01`｜共享合同、唯一纯 reducer、Claude runner event sink 与 WebContents 迁移 adapter；独立复跑 typecheck、目标测试 16/16、diff check 均 PASS。
- [x] `M0-02`｜Main-owned ProjectChatBroker core、workspace single writer、run/prompt 路由；独立复跑 typecheck、目标测试 46/46、diff check 均 PASS，尚未 production wiring。
- [x] `M0-03`｜typed IPC、sender/frame/project capability、Main app-global permission disabled seam；独立复跑 typecheck、目标测试 38/38、diff check 均 PASS，未注册 production handler。
- [x] `M0-04`｜每项目唯一 Project Chat Window manager、scoped profile 参数与原子 view-state disabled seam；独立复跑 typecheck、目标测试 40/40、diff check 均 PASS。
- [x] `M0-05A`｜收窄 project-window preload profile；补齐脱敏模型/context/文件/附件/status typed capabilities与安全 thread snapshot；独立复跑 typecheck、目标测试 38/38、diff check 均 PASS，仍未 production wiring。
- [x] `M0-05B`｜fork/edit-resubmit/archive/pin/model/diff-review 已收进 broker intent；独立复跑 typecheck、目标测试 49/49、diff check 均 PASS，仍未 production wiring。
- [x] `M0-05C`｜broker 与现有 Main workspace mutations 已共用唯一 operation coordinator；独立复跑目标测试 61/61、完整 Electron 199/199、typecheck 与 diff check 均 PASS，仍未 production wiring。
- [x] `M0-05D`｜真实 runner adapter、durable scoped read services、附件 realpath/symlink containment；独立复跑目标测试 53/53、完整 Electron 204/204、typecheck 与 diff check 均 PASS，仍未 production wiring。
- [x] `M0-05E`｜Main-owned presence/prompt owner、broker-owned rewind；Terra 回报 typecheck、目标 73/73、完整 Electron 210/210、diff check 均 PASS；按用户指示不再重复验证。
- [~] `M0-05F`｜default-off production composition，原子收口 TaskHome/sink/handler 与 feature flag；已实现，flag 现为默认开启。
- [~] `M0-05`｜主窗口 snapshot 投影、封闭 renderer full-snapshot writer；已实现。**遗留半迁移缺陷见上方阻塞项。**
- [~] `M0-06`｜完整独立项目 Chat UI、Revision 1 `agentCommandChannel` 迁移；目标测试 36/36、完整 Electron 221/221 通过。M0 Gate 因 `FIX-WS-01`/`FIX-CHAT-01` 未通过。
- [~] `M3-01`｜Workspace Tab durable backing Project：Main-only tab-id Chat API、canonical path repair/lazy backfill、重复 root 去重与安全 sender 负例；实现与目标自动化检查已提交本轮门禁，正式验收待独立证据。
  - 流程缺口：该实现**未经 `work-orders/` 派单**，违反 work order 执行规则；已在 change 的 `tasks.md` 与 `work-orders/README.md` 补记，不追溯回滚。

#### M1：网站入口（M0 Gate 后）

- [~] `M1-01`｜严格 protocol parser、safeStorage Binding、幂等 receipt stores；typecheck 与目标测试 7/7 通过。
- [~] `M1-02`｜mac/argv cold-warm deep link、固定 HTTPS Ticket、accepted/rejected 回执与提交线性化；目标测试 31/31 通过，arm64 DMG 打包环境失败保留为发布风险。
- [~] `M1-03`｜配对对话框、Settings 网站连接、新任务不打断/徽标规则；授权环境完整 Electron 267/267 通过。
- [~] `M1A-01`｜Preview 窄 deep-link 捕获；目标测试 33/33 通过。

#### M2：Agent 修改期 Runtime 收口（M0 Gate 后，可与 M1 前半并行）

- [~] `M2-01`｜可靠 before-tool lease/actual Diff、potential runs、三条件 settle、generation fence；目标测试 42/42 通过。
- [~] `M2-02`｜接入现有 Runtime：静态自动 build/last-good、development-only、失败/取消回退与双 Host 状态；安全断言 92/92、完整 Electron 243/243 通过。

#### 缺陷收口（阻塞 M0 Gate 与 Development Check）

- [~] 模型目录同步｜保存模型设置后向各窗口发送无凭据刷新信号，项目对话和首页重新读取候选；已删除选择回退到可用模型。类型检查与相关自动化测试通过；实际桌面窗口中新增、删除模型及跨窗口刷新仍待 GUI 复核。
- [~] Runtime 独立窗口模型选择｜修复模型目录对合法空模型档位的错误拒绝，以及新对话所选模型的显示计算；typecheck 和相关测试 25/25 通过。仍需在实际桌面窗口复核模型显示、切换及新对话提交。
- [~] `FIX-WS-01`｜单一 Main-owned 命令通道 `chat-workspace:command` 已落地（六个 variant + revision 门槛 + 回读校验 + DTO 结构性拒绝快照载荷），纯转换集中于 `src/workspace-commands.ts` 并由 `WorkspaceSession` 复用；`ATDD-WS-201` 归属矩阵已落盘。typecheck exit 0，新增目标测试 30/30，`vite build` PASS。正式验收待 `CHECK-02`。
- [~] `FIX-CHAT-01`｜主侧边栏归档/置顶已走 broker intent（显式 boolean、目标项目自身 generation、pending fence、单次 stale 重试）；busy 判定改读 snapshot 事实并覆盖全部 purpose，broker 路径移除隐式 cancel 并新增固定提示；readiness 拆为 `probing | enabled | legacy`。两处实现偏离已在任务单记录。正式验收待 `CHECK-02`。
- [x] 收尾｜`runtimeEditStatus` 三条状态文案已改走 i18n（`runtime.editFailed / editSaving / editActive`），中英文同步。

#### 验证门禁

- [ ] `CHECK-02`｜前置已完成，可执行独立 Development Check；必须覆盖单 writer、同 thread busy、项目生命周期落盘与重启回读、secret/IPC/deep-link 安全负例、幂等、窗口关闭、prompt owner、Runtime generation/last-good 和现有 Chat/Runtime 回归。
- [ ] 正式 Acceptance｜仅在用户另行授权后逐条验证 `ATDD-CHAT-201`–`ATDD-A11Y-201`（含新增 `ATDD-CHAT-210`、`ATDD-WS-202`–`204`）；Development Check PASS 不自动等于正式验收。

### 1.2 Workspace Tab 与可复用 Runtime（Revision 5）— 已关闭

- **Change**：[`chg-20260825-local-app-tabs-runtime`](changes/archive/2026/chg-20260825-local-app-tabs-runtime/proposal.md)（已归档）
- **PRD**：[`prd/local-app-runtime/README.md`](prd/local-app-runtime/README.md)
- **验收契约**：[`prd/local-app-runtime/acceptance.md`](prd/local-app-runtime/acceptance.md)
- **当前状态**：2026-08-27 按用户指示关闭，`delivery=done`、`coverage_gate=degraded`。关闭前实跑 `npm run typecheck`（PASS）、`npm run test:electron`（147/147）、homepage `npm run build`（PASS，104 个 HTML）。
- **关闭时的已知缺口**（详见归档包 `evidence.md` 的“关闭记录”）：Revision 5 的独立 Development Check 未执行；`R-UI-HEIGHT-01` / `R-UI-FLOW-01` 两条 GUI smoke 未执行，首页布局返工 attempt 3 的视觉回归无人复核；`project-verify` 仍为 `BLOCKED`。**Change 关闭不等于产品正式验收。**

#### Revision 4 当前开发

- [x] `DEV-P0-05`｜把静态项目默认打开路径改为直接加载 last-good 构建，不启动常驻 npm/Next 进程；实现手动构建、stale/失败回退、静态协议安全边界与显式 dev fallback，并把 CodeNow Wiki 改为可静态导出。来源：`C-010`–`C-012`。
- [x] `CHECK-P0-04`｜对静态零 spawn、固定构建命令、路径/符号链接隔离、last-good/late event、dev fallback 和 CodeNow Wiki 导出执行独立 Development Check；结果 PASS，不修改正式 Acceptance 状态。

#### Revision 2 当前开发

- [x] `DEV-P0-04`｜将 Local App 用户概念迁移为 Workspace Tab/Runtime；实现自定义命名与重命名、右键/键盘菜单关闭、Tabs 位于新对话/搜索上方、schema v3 迁移、项目首页 `Overview / Runtime` 双系统、Runtime 多 host 与独立 PreviewSession。来源：`C-006`–`C-009`。
- [x] `CHECK-P0-02`｜独立检查迁移安全、Main 权威写入、Tab 交互、首页两套系统隔离、consumer/release 和 late event；第三轮 Development Check 为 PASS，不修改正式 Acceptance 状态。

> 下列开发项的实现已经落盘并通过自动化检查；根据本文件门禁，在 6 个真实 Electron 端到端证据补齐、Acceptance 全部通过前暂不勾选或归档。

#### P0：用户可见闭环

- [~] `DEV-P0-01`｜实现 Local App Definition/Tab、侧栏 `New Tab`、首次目录选择与信任确认、创建/激活/关闭及旧快照迁移。来源：`C-001`；验收：`ATDD-P0-01`。
- [~] `DEV-P0-02`｜实现 AgentOS 自动依赖准备、`npm run dev`、动态 readiness、运行状态、日志、重试、停止和进程回收基础。来源：`C-002`；验收：`ATDD-P0-02`。
- [~] `DEV-P0-03`｜以 `/Volumes/macOS/Github/codenow.wiki` 做首个真实接入，确认 `next dev` 自动启动和页面预览，不硬编码路径以外的产品逻辑或端口。来源：`C-003`；验收：`ATDD-P0-03`。

#### P1：交付前必要正确性

- [~] `DEV-P1-01`｜实现 Tab/Runtime/Preview 分离、同应用 Runtime 复用、AgentOS 恢复后自动启动、generation 防迟到事件和退出时进程树清理。来源：`C-004`；验收：`ATDD-P1-01`。
- [~] `DEV-P1-02`｜实现独立无 Node Preview、HMR/刷新/重启、导航/弹窗/权限限制和安全负例测试。来源：`C-005`；验收：`ATDD-P1-02`。

#### 实施门禁

- [ ] 实现前冻结首期 `TrustedLocalProcessAdapter` 的安全文案与环境变量 allowlist；不得把它描述为生产级 OS 沙箱。
- [ ] 为 Local App writer 任务分配精确代码路径、diff 基线和唯一实现者；实现后按风险触发开发质量检查。
- [ ] CodeNow Wiki live smoke 需要实际启动外部项目时，单独执行并保留真实日志/页面证据；fixture 不得替代。

### 用户反馈：Skill 执行与对话删除（2026-11-18）

- [~] Skill 执行已改走 Main 创建并提交运行，保留 Skill 元数据及停止入口；删除成功后主动回读项目快照。`npm run typecheck` 与相关 Electron 测试通过；尚未在实际桌面应用和真实模型上复现、验证。删除界面不刷新的原始触发条件仍待 GUI 复核。

## 2. 未排期 Backlog

> 不属于任何 active change。来自 `chg-20260825-local-app-tabs-runtime` 关闭时迁出。

- [ ] `LATER-02`｜Claude Agent SDK 通过通用 SandboxBroker 在项目运行时中读写、安装依赖和控制进程。
- [ ] `LATER-03`｜确定并实现生产级跨平台 Sandbox Provider；完成项目外文件、网络、环境变量和子进程逃逸验证后再声明强隔离。
- [ ] `PERF-P2-PID-REUSE-001`（P2）｜测试 fixture 的异常兜底在极窄窗口按刚写入的裸 PID 发 TERM/KILL，理论上存在 PID 复用误杀。生产 Runtime 清理路径不受影响。来源：`chg-20260825-local-app-tabs-runtime` PERF 轮质量检查。
- [ ] `GUI-REG-01`｜补 `R-UI-HEIGHT-01` / `R-UI-FLOW-01` 的 Electron GUI smoke：Workspace Runtime 全高预览、Overview/Runtime 常规与窄宽度布局。首页布局返工 attempt 3 至今只有 typecheck 覆盖。
- [ ] `GUI-REG-02`｜复验网页工作台打开时侧栏菜单的右键与“…”入口，确认菜单完整显示、操作可点击，并检查窄侧栏；已调整菜单位置，尚缺 Electron GUI 实测。

> `LATER-01` 已被 Revision 2 的“项目首页独立 Runtime 页”取代，不再跟踪。

## 3. 验证与文档状态

- [x] 业务实现完成后进入 `project-verify`，由独立 `quality_verifier` 逐条验证 `prd/local-app-runtime/acceptance.md`（2026-08-25 首轮：10/16 通过、6/16 待补证据、0 失败）。
- [ ] 正式验收通过后，才能把 Acceptance 标记为正式通过并更新模块总体验收状态；已实现的 Revision 4 开发事实已同步为 Current/as-built。
