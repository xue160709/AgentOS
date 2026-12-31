# 聊天与 Agent 运行时技术文档

## 个人对话的运行边界

主窗口复用[消息代理](../../electron/project-chat-broker.ts)。主进程核对个人目录和会话归属，在进入[运行器](../../electron/agent-runner.ts)前签发本轮内部标记。个人对话不继承用户项目的目录、项目默认、资料库或跨项目查询权限。普通项目、助手私聊和独立项目窗口不得接管个人会话。

## 资料库与记忆的本轮上下文

[消息代理](../../electron/project-chat-broker.ts)按主窗口调用方、会话来源、参与者和用户意图签发本轮标记。只有通过校验的 ID 引用会进入[运行器](../../electron/agent-runner.ts)。运行器与记忆交接分别取值，在新会话和续聊的本轮输入中组合，原始问题和记忆交接不含自动检索的正文或命令。历史用户消息只记录是否手动引用过，草稿保存引用身份。模型回答和查阅活动可以携带带版本的定位链接。

[本轮检索](../../electron/library/consult.ts)限定手动选择的并集，或按授权分组选文档。交给模型的目录最多 12 组，主动附带至多 3 份正文节选。手动指定时优先覆盖所选文件和各个分组。未命中时可用本轮工具继续查找。自动准备限时约 2.6 秒，手动准备限时约 35 秒。

Codex 新会话有查阅范围时登记 [agentos_library](../../electron/agent-backends/codex/library-tool.ts)。已有会话若没有此声明，仅使用宿主查找的片段。其余 CLI 在原工具策略允许时可使用[本机专用命令](../../electron/library/cli.ts)。两种方式都只接受列举、搜索、详情、按页或行读取操作，禁止传任意路径。每轮至多 32 次。取消、结束、改权或项目身份变化时拒绝后续调用和迟到结果。隔离模式、压缩、斜杠指令或主动拒绝时不提供本轮范围。

## 项目应用的调用与追问

[调用代理](../../electron/project-app/chat.ts)先核对项目、应用版本、授权与目标。一次性模型和技能请求只提供受限文本执行。会话和 Bot 复用 [ProjectChatBroker](../../electron/project-chat-broker.ts)，应用接收公开状态和本轮文本。`pickThread` 让用户选择对话，`history` 和 `tools` 分别校验权限与本次同意。未获授权的对话标题、工具内部数据和私有提示不作为能力列表或历史返回。

[窗口回传](../../electron/project-app/window-followup.ts)与[原生输入流程](../../src/components/chat/use-app-window-followup.tsx)绑定原始调用、当前会话和接收者。`ChatPanel` 的呈现方式与调用身份分离。切换时沿用运行 ID 和业务对象。重复操作用相同请求键复核，确认失败后再显式重试。应用只应在最新轮次、对象和版本匹配时采用结果。

[应用讨论](../../electron/project-app/discussion.ts)要求 `agent` 和 `group`。主持使用项目模型或选定 Bot，候选为 2 至 12 位不同且获准的 Bot，排除主持。主持选择 2 至 3 位参与。默认预算 50,000 tokens，另可指定 120,000 或 250,000。选人、执行和点名都要复核名单，不把无法验证的结果改为全员执行。点名走原群聊中的单个目标。任务使用讨论公开上下文，不新增常驻记忆。

## 个人指令和技能

`electron/agent-context.ts` 发现个人主目录中的 `AGENTS.md` 和 `skills/<名称>/SKILL.md`。同名命令依次优先使用项目、当前 Bot、个人和其他兼容来源。Bot 身份由主进程核实，工作目录不会把父级或其他 Bot 的指令当作项目指令。群内临时发言仍走受限文字调用，不加载 Bot 私有记忆或工作文件。`electron/home-skills.ts` 只更新内容仍与上次安装一致的内置文件。

## 恢复原文和群聊边界

独立建群由 `ProjectChatBroker.createGroupHome` 使用请求 UUID 创建内部工作区及唯一线程。重复请求核对原目录和线程归属。项目群继续使用选中的项目。两类群共用原有的公开轮次和历史，`groups/` 里的资料与公开结论由[持久化模块](../persistence/technical.md#配置工作目录与历史)生成。

`FailedPromptRecovery.tsx` 只向当前编辑器提交用户确认的恢复方式，发送仍经过统一提交入口。`BotGroupDialog.tsx` 和 `BotWorkspace.tsx` 在当前窗口保存待发讨论，返回时按项目、成员与完整的模型引用重新核对。`electron/collaboration/group-runtime.ts` 及 `group-context.ts` 区分讨论状态与下一轮接收者，重新邀请仍走现有公开上下文和权限检查。

[提交准备](../../electron/chat-preflight.ts)与项目、开发两个 Broker 在预检和入队前核对可用性和历史。编辑起点含原提问、消息数量和末项标识。展示用的子任务不加入真实历史计数。旧调用缺少起点时从预检时的记录开始保护。编辑不能绕过群聊、附件、资料和接收者条件。发生冲突时，[记录编辑器](../../src/components/chat/Transcript.tsx)保留修改，交由用户转回草稿。[提示映射](../../src/chat-recovery.ts)区分明确未提交、无法确认投递、准备中、停止与保存失败。

群聊首次发起时先锁定创建过程。未收到回执时，原窗口保留这次请求、线程与轮次标识。核对相同请求不重复建线程或扩大发言范围。建群表单换参与者、主持或议题时使用独立讨论。重邀按确认的公开话题构造新一轮，不能把讨论结束后的私聊带入。手工指定接收者与自动解析的点名分别处理。

## 持久身份与单次执行

`src/bot-profiles.ts` 定义公开身份、绑定和管理命令。`electron/bot-commands.ts` 处理主窗口命令，`project-chat-broker.ts` 在队列中重新验证身份、路由、所选模型和运行状态。`bot-chat.ts` 根据角色、模型、范围和记忆版本计算会话标记。切换后丢弃旧原生会话、私有摘要和回滚检查点，保留可见历史。`agent-runner.ts` 按本次身份组装指令，沿用后端适配器与权限检查。

`src/group-members.ts` 用 Bot ID 区分同型号的参与者，普通型号沿用原目标键。`electron/collaboration/group-bots.ts` 按轮确认资料版本，每位成员只得到自己的指令。`group-flow.ts` 负责分工、点名、复核和结束。旧的纯模型讨论不依赖 Bot 资料。

项目提交在模型预检结束后再核对 Bot 身份，不能只比较模型名。角色失效或存档身份损坏时保留可见历史，清理不再适用的原生会话、摘要和撤回关联。资料读取可复用[按文件版本缓存的资料副本](../persistence/technical.md)，私有记忆仍按当次使用范围加载。

## 同页讨论的调用与记录

`src/group-intent.ts` 只解析用户草稿。界面用已配置的完整身份发送参与名单和本轮点名对象。主进程校验来源、任务类型、当前模型、成员去重和预算。`electron/collaboration/group-flow.ts` 只组织分工、回答与复核。它通过注入的接口读取快照、请求回答和发布消息，不直接导入 CLI 适配器。`group-runtime.ts` 负责线程、取消、用量和顺序，`turn.ts` 通过后端注册表发起独立的受限调用。

`group-context.ts` 只提取已完成的对话文字与发言人，过滤已中断轮次，并遮盖常见凭据和本地路径。首轮成员使用同一份快照和各自任务。每次复核重新取公开发言。临时调用不复用原生会话。回到原主会话续聊时，通过消息增量补充未收到的公开发言。

模型请求可以并行，消息写入通过项目聊天 broker 串行提交，提交时检查对话、当前主持、末条消息、轮次和取消信号。停止或重启后不重发。主持默认可定向复核 1 次，可设 0 至 2 次。默认用量停止线为 12 万 Token，并发批次可能越过停止线。单次请求最多 3 分钟，一轮最多 10 分钟。临时请求进入用量收据，正式对话复制发言时不重复结算。

## 临时文本请求与有限协作

`electron/collaboration/` 将命令校验、调度、持久化、单次调用和讨论协议分开。主进程校验来源、成员、项目、模型及思考强度。每次临时请求使用独立目录、会话和取消信号，复用后端注册表和 CLI 更新互斥机制。Claude Code 使用空工具集，Codex 逐个禁用继承的 MCP 并在发送前核对实际状态，DeepSeek Harness 使用进程内工具限制和就绪检查，Antigravity 使用本次的无工具代理。适配器仍需拒绝任何工具批准。会话开始时登记归属，结束时结算已报告用量。

人工传信和回信以操作标识去重。求助最多 3 次调用。自主协作要求结构化分工和可核对的证据，首轮并发，追问按成员序号校验，每次最多选一个成员。最大调用次数为 2 加成员数再加追问上限的两倍。追问默认 1 次，可选 0 至 2 次。用量停止线可选 5 万、12 万或 25 万 Token，默认 12 万。并发中的调用可能超出停止线。单次调用超时 3 分钟，整次协作超时 10 分钟。

协作记录和去重回执在用户数据目录内的 `thread-collaboration-v1.json` 保存，重新打开后中断状态交给用户决定。临时旁聊和成员各自的上下文快照不进入此文件。

## 运行与外部回执

[聊天核心](../../electron/chat-broker-core.ts)由线程、请求和窗口代次定位当前运行。窗口重开接回未结束的请求和待答项。适配器静默返回或异常时也要收尾。终态保存、回调异常和上下文移交都要重新检查请求归属，晚到的回调不能释放新一轮的锁。多个待答项按各自请求解除，不能回答其他窗口的审批。[提问与审批](../../electron/agent-runner-prompts.ts)在拒绝、撤销、停止或终态时回收。

主进程保留最多 64 份近期结束结果供按请求查询。窗口收到的运行摘要不重复附带完整最终回答和原生会话句柄。[外部任务](../../electron/agentos-external-task.ts)按原项目、线程、请求三者接收进度与终态，初读失败仍等待对应事件，设置未读失败不会阻止已受理任务回传。进度不携带对话正文，完成时只取终态结果。重试回执不会重提任务，已记录终态不接受过期进度。

## Runtime-scoped Chat Broker

原始技术合同见 [`chg-20260818-agent-command-channel@3`](../../changes/active/chg-20260818-agent-command-channel/technical.md) 的 `T3.2`–`T3.12`。

### 单一聊天核心

- 项目和 Runtime 复用 `ChatBrokerCore`；Project facade 与 Runtime facade 共用 Main 串行 writer、Runner/event sink、Transcript reducer、后端会话、权限、prompt 和 Diff，不创建第二套 Chatbot。
- 新 `RuntimeDevelopmentThread` 使用现有 ChatThread base，固定 `purpose='runtime-development'` 并绑定 `runtimeScopeId`、Runtime owner 与可选 `runtimeDefinitionId`。
- Runtime Thread 使用独立 metadata collection/table 和 JSON sidecar，不写入强制 `project_id` 的普通 `threads` 表。普通项目列表从数据查询层排除 Runtime Thread；全局搜索明确返回 Runtime 名称、归属和专用窗口 route。
- 旧 Project Thread 不猜测迁移；既有 Workspace backing Project/Thread 不自动删除或改写，避免覆盖用户数据。

### capability、cwd 与事件路由

- Runtime 开发 BrowserWindow 注册固定 `{kind:'runtime-development', runtimeScopeId, routeGeneration}` capability；query 不是授权，preload 不暴露 desktop 或普通 Project Chat API。
- Project Runtime submit 由 Main fresh-read `cwd=<project root>`、`runtimeRoot=<project>/.agentos`；Workspace Runtime 使用 canonical Runtime root。renderer 不能传 owner、cwd、root、generation 或 prompt eligibility。
- Runner accepted 前冻结 `requestId -> scope/thread/routeGeneration/developmentGeneration`；事件、prompt 回答、Diff、cancel 和 late terminal 只能写该 route。
- Runtime window 关闭先同步登记 `exitRequested`，再 flush view state 和注销 capability。active Run 继续写 durable Transcript；waiting prompt 暂无 owner，主窗口提供重开入口，重开后只转移一次。
- Main 对 Edit/Write/NotebookEdit 目标执行 runtimeRoot containment；无法可靠归因或 root 外 diff 不计入可保存修改并进入恢复态。Runtime scope 不提升既有权限，也不宣称 OS 级强隔离。

### 存储、搜索与恢复

- view state 按 runtimeScope 保存 selected Thread、draft 与 bounds；关闭/重启可恢复。Runtime Definition 删除后历史只读保留，submit 禁用。
- SQLite Runtime thread table 与独立 JSON sidecar 使用单调 `runtimeThreadRevision`，旧版本保存普通 workspace 时不得删除；回滚不把 Runtime Thread 转成 Project Thread。
- app quit 不执行未知半成品 build；Thread/Transcript/draft/last-good 保留。旧 scope generation 的 event、prompt 与 build callback 全部拒绝。

### 测试门禁

- 自动化覆盖 scope spoof、wrong window/subframe/Preview、跨 Runtime threadId、store round-trip/rollback、普通列表过滤、global search route、close/reopen prompt owner 和 late-event fence。
- Electron smoke 覆盖 Project/Workspace 同路径但窗口与历史独立、普通列表无 Runtime Thread、全局搜索回到专用窗口、running/waiting 关窗不取消，以及保存中重开不被旧结果覆盖。

## 项目 `.agentos` Runtime prompt（Change revision 3：Current / as-built）

Main 只在两种资格来源满足时调用 Runtime prompt builder：（1）对应独立项目 Chat 窗口的 sender capability 发起普通提交或编辑重提；（2）main-window capability 发起的「让 Agent 创建 Runtime 网页」专用编排。Main 从权威项目路径以 `projectRuntimeRoot(project.path)` 派生 `runtimeRoot`，再追加项目 Runtime 网页的文件、资源、依赖和构建配置必须位于绝对 `<project>/.agentos/` 的语义。

该 system prompt 还要求 Agent 先只读分析项目根已有的文档、数据、代码和内容，再使用 Next.js、React、TypeScript 构建基于这些真实内容的数据可视化工作台。Next.js 必须配置静态导出；Agent 必须在 `.agentos/` 执行 `npm install`，再执行 `npm run build`，并以成功产出 `out/index.html` 作为完成条件。Python、Flask、Streamlit 或其它 Python 方案不得成为 Runtime 实现、服务或启动入口。创建按钮发送的中英文用户提示保持相同约束，避免仅依赖单层提示。

主窗口普通 Chat、Agent command、Website task、Task/Home managed run、Workspace/非项目请求和路径失效项目不得注入。renderer 不得传入 `runtimeRoot`、prompt scope 或等价资格标记；Main 从 sender capability / 专用编排判定 eligibility。创建按钮 IPC 只接受 main-window capability，并负责打开或聚焦对应项目独立 Chat 窗口、在其中创建并选中线程并提交请求；主窗口不得产生空对话副作用。prompt 不授予任何额外能力，Agent cwd 保持项目根。项目 run 结束后，Runtime 页面可只读检测「`.agentos` 缺失且项目根新增疑似网页工程」并提示目标路径；检测不得移动/复制/删除文件或自动重试。该反馈与 Agent run 终态、静态 last-good 和 Workspace Runtime 生命周期相互独立。

## Revision 2 已实现基线（未正式验收）

Revision 2 已将 renderer-local Chat 写入路径迁移为 Main-owned `ProjectChatBroker`，业务实现已落盘但正式 GUI 验收尚未执行；完整冻结合同见 [`../../changes/active/chg-20260818-agent-command-channel/technical.md`](../../changes/active/chg-20260818-agent-command-channel/technical.md)，网站线协议见同目录 `protocol-v1.md`。

已实现的关键边界：

| 边界 | 冻结决定 |
| --- | --- |
| 事实源 | Main 串行写 thread/transcript/run/session/diff/workspace revision；renderer 只消费完整项目 snapshot |
| Runner | `ClaudeAgentRunner` 通过 event sink 向 broker 发事件，不直接持有单个 renderer `WebContents` |
| 并发 | 同 thread active 时第二次 submit 返回 `thread-busy`，不隐式取消；不同 thread 可并行 |
| 窗口 | 每项目一个 BrowserWindow，固定 project capability；关闭视图不 cancel run |
| IPC | `window.projectChat` typed bridge；Main 校验 sender、main frame、renderer URL 与固定 project capability |
| 权限 | app-global Main preference，缺省 `auto`；submit 线性化时捕获，网站协议无权限字段 |
| 网站 | safeStorage 加密 Binding credential；fixed HTTPS well-known Ticket；accepted 只表示 thread durable + runner 返回 requestId |
| Runtime | 可靠 before-tool lease/actual diff 才记 mutation；三条件 settle，1,500ms stable / 30,000ms max；旧 generation 不切 last-good；仅独立项目 Chat 普通/编辑重提或 Main-owned 创建编排可注入 `.agentos` 路径约束 |

历史实施顺序为 `M0 contracts/broker/window` → `M1 binding/deep-link` 与 `M2 runtime settle`。当前 Main broker 已默认开启，同 thread busy 返回 `thread-busy`；下方更早期“新请求取消前一个请求”的描述仅是 Revision 1 历史基线，不得作为 Revision 3 实现依据。

## 代码入口

| 路径 | 作用 |
| --- | --- |
| `src/claude-chat-types.ts` | 聊天提交、附件、权限、事件、模型和搜索相关共享类型。 |
| `src/agent-command-channel.ts` | 无 UI 的全局 Agent 指令通道；配置阶段绑定项目，发送时创建独立线程并返回 `threadId`。 |
| `src/components/chat/ChatPage.tsx` | Composer、模型/权限选择、Agent IPC 事件和线程状态同步。 |
| `src/components/chat/chat-run.ts` | Chat Run 事件折叠、竞态处理和 transcript 更新。 |
| `src/components/chat/Composer.tsx` | 输入框、命令、提及、附件和提交交互。 |
| `src/components/chat/composer-suggestions.ts`、`use-composer-mentions.ts`、`composer-references.ts` | 触发词、分组、对话排序与引用范围。 |
| `src/chat-permission.ts` | 根据适配器能力、模型来源与 Runtime 范围确定生效权限。 |
| `src/components/chat/ChatThreadView.tsx`、`src/components/chat/Transcript.tsx` | 对话时间线渲染。 |
| `src/components/chat/AgentInputPromptModal.tsx` | Agent 选择题/用户输入弹窗。 |
| `src/components/chat/GenerativeWidget.tsx`、`src/components/chat/generative-ui.ts` | agent-ui 按行解析并由 React 渲染。chat-html 仅普通聊天启用，限制为净化后的无脚本插图。 |
| `src/components/AppAgentStatusPopover.tsx` | Agent 状态面板；展示 MCP server 状态、失败摘要、工具数量和进入项目 MCP 设置的跳转。 |
| `electron/agent-runner.ts`、`electron/agent-backends/` | 按完整模型绑定路由到对应适配器，统一输入、权限请求与事件。 |
| `src/chat-handoff.ts`、`src/chat-preflight.ts`、`electron/chat-preflight.ts` | 历史交接、操作和附件校验。 |
| `electron/claude-agent-runner/mcp.ts` | 项目级 MCP server、tool policy、环境变量模板和 runtime options 合成。 |
| `electron/claude-agent-runner/web-search.ts` | 按全局搜索设置生成 native 或 AgentOS Provider WebSearch runtime options，并提供 Provider 连接测试入口。 |
| `electron/claude-agent-runner/web-search-provider.ts` | DuckDuckGo HTML Search、Brave Search、Tavily Provider registry、请求归一化、结果格式化和 Provider 错误分类。 |
| `electron/claude-agent-runner/*` | 本机 CLI 消息路由、输入归一化、配置、diff、事件合并等子模块。 |
| `electron/claude-cli-message-router.test.mjs`、`electron/chat-run.test.mjs`、`electron/claude-agent-runner-mcp.test.mjs`、`electron/claude-agent-runner-web-search.test.mjs` | 运行时关键测试。 |

## 思考强度的传递

`ChatModelPick.reasoningEffort` 是可选项。`src/reasoning-effort.ts` 按后端、型号和实际目录限制选项。`electron/chat-model-projection.ts` 向项目和 Runtime 窗口传递相同的公开能力，保留密钥、启动参数和程序路径在主进程。比较模型目标时忽略强度，比较持久化选择时保留强度。仅变更档位不会创建新会话。

| 工具 | 适配器如何传递 |
| --- | --- |
| Claude Code | 显式选择时传 CLI 的 `--effort`，Haiku 隐藏选项。兼容服务只开放基础档位 |
| Codex | 优先使用本机模型目录，按轮写入 `turn/start.effort` |
| DeepSeek Harness | 原生 DeepSeek 型号使用 `initialize.reasoningEffort`，可选关闭、低、高和最高 |
| Antigravity | 从变体区分模型系列和档位。ACP 先选模型，再提交 `session/set_config_option` 的 `thought_level` 并检查返回。未覆盖时沿用原变体 |

`electron/reasoning-effort.test.mjs` 和两个聊天 broker 回归覆盖支持范围、默认行为、续聊和重载。[四工具运行记录](../../changes/archive/2026/chg-20261224-recent-usage/verification.md)

## Claude Code 本机会话

[会话适配器](../../electron/agent-backends/claude-code/session.ts) 只启动经本机路径解析的 Claude Code，使用双向 stream-json。权限请求、用户问答、状态查询、取消和文件回滚都通过当前进程关联。项目 MCP 配置用受限临时文件传入，应用内 MCP 通过协议桥接，结束时清理。服务商密钥留在主进程的个人模型转发层。自带模型沿用本机登录。

聊天、连接测试和无工具意图解析使用统一的必需启动参数，包含 `--forward-subagent-text`。握手成功后才写入用户正文。程序拒绝参数时结束启动并返回固定更新提示，不切换程序或去掉参数重试。子代理内容按[消息协议](../../electron/agent-backends/claude-code/protocol.ts)归属。上下文用量来自 `get_context_usage` 的实际查询结果。

## 执行过程和子代理的归属

子代理属于主对话的某一轮。回放优先使用已保存的执行过程，原生记录按父会话与委派线索补充。旧工作区线程只有在原生标识、主回复条数和逐条摘要均匹配时才补回缺失的子任务。补充结果只用于展示。[最近对话的读取](../workspace-session/technical.md)与[用量统计](../model-settings/technical.md)共用归属关系。

[Codex 子轮跟踪](../../electron/agent-backends/codex/child-turns.ts)以当前根轮和仍存活的子轮为准。开始应答与第一批通知同包时先绑定本轮。确认前有界暂存，已关闭轮次不能被同一子会话的迟到通知重新激活。异步回答审批前再次核对归属。阶段块标识随历史保存，重开时按原块折叠交错的进度与完成快照。

四个适配器在单次请求内识别消息、思考、工具调用和子任务。共享逻辑位于 `electron/agent-backends/timeline.ts`。子会话以本轮本地编号关联，事件可带父编号和一条增量步骤。页面不需要用可复用的子会话标识查询后台。

| 来源 | 分段和结果 | 子任务来源 |
| --- | --- | --- |
| Claude Code CLI | 消息与内容块共同定位思考。核对流式分片与完整快照，按工具调用编号取结果 | Agent 或 Task 调用和 parent_tool_use_id 决定子流归属 |
| Codex app-server | 每个线程分别处理 item、文本增量、摘要、命令输出和完成快照。没有文字时只记录状态与耗时 | 父子线程关系、协作工具与子线程消息。仅有协作摘要时带独立标记 |
| DeepSeek Harness | session.event 按会话和序列号去重。按消息块保留 reasoning 和 text，工具输入及结果按会话与调用编号匹配 | subagent.started、子会话事件、目录信息与 subagent.finished |
| agy ACP | 分开处理思考分片、消息、工具发起与更新。invoke_subagent 成功只确认派发 | 仅跟随本轮对应的本机 CLI 记录，缺少可靠匹配时保留任务并标明未收到回复 |

agy 在当前会话的生成目录内查找新增子代理描述。恢复会话时排除旧描述。按 UUID 和固定目录读取，校验实际路径、工作区、父会话来源、角色及任务。描述上限为 64 KiB，子记录上限为 8 MiB。对写入中的不完整记录允许补读，取消时停止。适配入口为 `electron/agent-backends/antigravity/subagents.ts`，不解析模型提供的文件路径来读取日志。

### 从事件到历史

- 合并器按请求、子代理及内容块分别累计文字。主进程通过 `src/project-chat-reducer.ts` 处理主流与子流。子代理的步骤保存在自己的 steps 数组。调用编号只在对应请求和所属流内定位。已有完整回复时，摘要不能覆盖它。
- 审批沿用主运行的权限通道。子任务结束只结束该任务的在途步骤。主请求进入终态后忽略迟到事件，未完成步骤不继续计时。
- 工具预览按纯文本展示，默认上限为 32,768 个字符，常见认证字段会被遮蔽。窗口投影只传递允许的字段。已有历史继续可读，热读取保留活动状态，冷启动将失联步骤标为中断。
- `src/components/chat/Transcript.tsx` 负责主对话和分组，`src/components/chat/SubagentPanel.tsx` 负责选中代理与详情。二者复用工具、思考和阶段说明的渲染逻辑。

### 如何核对

`electron/chat-timeline.test.mjs` 覆盖分段与快照、复用编号、交错、终态和历史。实跑使用 `scripts/verify-chat-protocols.mjs`，需显式选择后端并开启在线验证。它只为临时双文件任务保存本地重放数据。`scripts/verify-chat-timeline.mjs` 可以实时接收上述事件，或从四份本地记录离线检查会话、恢复和项目窗口。实跑会消耗对应服务额度。[验证命令与各端实际能力](../../changes/archive/2026/chg-20261224-chat-timeline/verification.md)

## 输入框与会话能力

主窗口使用已有会话状态，独立窗口通过各自的 ChatBridge 读取当前线程状态。命令列表合并应用操作、项目技能和适配器实际返回的名称。Antigravity 从 ACP 的 `available_commands_update` 获取命令，按线程和会话隔离。只保留可用的命令名，界面负责合并同名项。

渲染进程和主进程使用同一个权限映射。主进程以注册的适配器为准。Codex 在启动、恢复和每轮请求中都指定审查方与沙箱。Antigravity 根据会话模式列表重设权限。Claude Code 在启动握手明确拒绝 Auto 时可用询问模式重试一次，发送正文后不得因 Auto 重发。DeepSeek Harness 默认的 SDK 配置走人工确认。

`/compact` 在技能展开前由 AgentRunner 处理。绑定的原生压缩会话沿用原路径，其他会话使用当前模型只读生成摘要。成功后记录交接摘要并清除旧会话绑定。下次会话从最近一份成功摘要及其后的消息构造上下文。取消、无效摘要和失败不提交该边界。

## 数据结构

- `ClaudeChatSubmitPayload`：文本、附件、threadId、modelPick、sessionId、cwd、permissionMode、promptMode 和由 Main 处理的项目身份；`runtimeRoot`、prompt scope 或任何 Runtime eligibility 标记均不属于调用方 payload。
- `ClaudeChatEvent`：主进程推送给 UI 的流式事件联合类型。
- `ChatState.items` 包含 message、commentary、tool、thinking、subagent、activity、context_compaction 和 file_diff。子任务包含状态、可用任务说明、步骤、回复或摘要及耗时。
- `ThreadRunState`：UI 侧进行中、等待中和提问中状态。
- `McpRuntimeOptions`：合成 `mcpServers`、`allowedTools`、`disallowedTools`、`toolAliases`、配置签名和未解析环境变量。
- `AgentWebSearchSettings`：全局搜索模式、Provider、Brave/Tavily API Key 池或 `${ENV_NAME}` 引用；旧单 Key 字段会兼容迁移为单元素池。
- `AgentWebSearchProviderTestResult`：Provider 测试结果、凭据状态、错误分类和恢复提示。
- `WebSearchRequest` / `WebSearchResponse`：内部 `agentos-web` MCP 工具的请求和 JSON 输出结构。
- `AgentCommandResult`：一次通道发送的 `commandId`、固定 `projectId` 与新建 `threadId`。
- `AgentCommandEvent`：通道线程复用的 `creating`、`running`、`waiting`、`asking`、`succeeded`、`failed`、`cancelled` 状态。

## 全局 Agent 指令通道

旧指令经已授权窗口创建 `app-command` 线程时，主进程按项目真实路径读取当前默认模型，通过可用性检查后再保存。后续纯文本提交沿用该模型。明确选过模型的 SDK 调用与普通聊天不按此入口覆盖模型。

`AppShell` 负责把 `agentCommandChannel` 配置到当前目标项目，并注入创建线程、提交 Chat Run 和打开线程的运行时能力。业务模块只传完整指令，不传项目 ID：

```ts
import { sendAgentCommand } from '../agent-command-channel'

const { threadId } = await sendAgentCommand(fullPrompt, {
  navigation: 'stay', // 改为 open 可立即打开新线程
  threadTitle: '选题写作',
})
```

需要观察长任务时，可通过 `agentCommandChannel.subscribeThread(threadId, listener)` 订阅状态，或用 `getThreadStatus(threadId)` 读取最新状态。`stay` 不会切换当前路由、活动线程或清空 Composer 草稿；新线程仍出现在普通线程列表中，用户可随时打开查看。

## 调用链路

```text
Composer → ChatPage → ProjectChatBroker / RuntimeChatBroker
  → 复核模型、权限和附件，确定会话归属
  → AgentRunner → Claude Code CLI 或 Codex、Antigravity、DeepSeek Harness 的 stdio 适配器
  → Broker 快照 → 对话时间线、审批弹窗与运行列表
```

```text
sendAgentCommand(fullPrompt)
  -> Workspace Session 创建非激活普通线程
  -> ChatPage.submitPromptInThread
  -> 项目对话运行时
  -> 通道按 threadId 转发运行态与终态
```

有效会话只发送本轮内容。新会话最多交接最近 18 条消息和 12,000 字。仅在本轮正文提交前明确确认原会话不存在时，才允许重新建立一次。登录、插件、配置、返回了其他会话或正文已交给工具后的失败都不能自动重放。dsh 的入队回执只表示已受理，适配器等待轮次结束再发布结果。停止审批会限时等待回包并关闭传输。迟到事件不能覆盖终态。

[CLI 进程与分行](../../electron/agent-backends/cli-process.ts)将分段输入逐段收集，遇到换行或文件末尾才拼接。单行限制为 48 × 1024 × 1024 个 UTF-16 码元，诊断尾部限制为 4,096 个码元。[JSON-RPC 传输](../../electron/agent-backends/stdio-jsonrpc.ts)对异常响应、断流和退出后的排空分别收尾。输出关闭后进程不退出或子进程仍持有管道时也有等待上限，停止时尽力先回传拒绝。工具的原始错误保留在诊断范围，界面展示可执行的下一步。

## 日志与调试

- `ClaudeAgentSettingsStore` 和 `ClaudeAgentRunner` 只记录配置摘要、模型名、endpoint host、工具/状态摘要，不记录密钥和用户隐私原文。
- `[AgentOS/WebSearch]` 日志只记录 provider、queryLength、结果数、耗时和脱敏错误摘要，不记录查询原文、API Key 或完整 header。
- 运行失败优先看 `ClaudeAgentRunner.getStatus` 脱敏快照、`lastError`、sessionId 和 permissionMode。
- 文件 diff 问题优先看 `electron/claude-agent-runner/file-diff.ts`。

## 测试与验收

- 自动测试：`electron/chat-run.test.mjs`、`electron/claude-cli-message-router.test.mjs`、`electron/claude-agent-runner-executable.test.mjs`、`electron/claude-agent-runner-mcp.test.mjs`、`electron/claude-agent-runner-web-search.test.mjs`。
- 指令通道测试：`electron/agent-command-channel.test.mjs`、`electron/workspace-session.test.mjs`。
- 关键覆盖：流式文本、result-only、cancel、orphan event、thinking/tool/activity/task/prompt、context compaction、file diff、并发提交阻止。
- WebSearch 覆盖：native 模式不注册 `agentos-web`；AgentOS 模式注册内部 MCP、alias `WebSearch`、禁用内置 `WebSearch`；Tavily POST 请求、DuckDuckGo 结果归一化、provider 状态、域名过滤、HTTP 错误分类、Brave/Tavily API Key 池顺序轮询、Provider Test 的 env-resolved/env-missing 分支。
- 交互流程复查：`ChatRun` 维护 request/thread ownership 与 terminal cleanup；`ClaudeAgentRunner` 在取消、拒绝权限和异常退出时清理 pending request；`ChatPage` 的语音输入使用 generation guard、draft range 和 submit 前 finalize，降低 late event 污染当前输入的风险。
- 验收契约：`prd/chat-agent-runtime/acceptance.md`。

## 边界情况

- 空提交不会启动有效 Agent 请求。
- 同一线程新请求会取消前一个活跃请求。
- stale session 报错时 UI 会清理旧 session。
- 图片附件受模型能力限制。
- MCP 或全局搜索设置变化会进入 runtime config signature，下一轮请求会重建 后端会话。
- MCP server 失败、需要认证、命令不存在、环境变量缺失或 HTTP 401 时，Chat 侧应提供可恢复入口而不是只显示通用运行错误。
- MCP tool 权限默认应走询问或显式 policy，不应因开启 Agent 权限绕过而全量自动允许。
- DuckDuckGo Search 直接读取 DuckDuckGo HTML 搜索结果；HTML 集成是实验性能力，可能遇到 bot challenge 或网络不可达，此时返回空结果而不是工具错误。
- Tavily/Brave 的认证、额度或套餐错误会映射为 `auth` / `quota` / `service` 等 Provider 错误；当 Provider 配置了多个 API Key 时，运行时会对可恢复错误按用户排序尝试后续 Key，并在 `web_search` 工具输出与设置页测试结果中给出脱敏恢复建议。

## TODO 对应项

- `TODO.md §14`：全页面点击式 E2E、Composer 语音 GUI 路径、真实 Provider live smoke 和交互流程专项证据补齐。
- `TODO.md §15`：MCP 与 WebSearch 接入 backlog，包括设置入口、SDK 参数接入、状态展示、工具权限、错误恢复、Provider 空结果/配额体验和测试。

## 最近同步

- commit：`27851a1fcbd8e8a85b0892d8a5d30db5a17acc5f`
- 日期：`2026-06-24`
- 变化摘要：同步全量 `project-verify`、WebSearch API Key 池增量验收与交互流程复查结果；Chat 运行时 acceptance 已全部通过，MCP/WebSearch 核心路径完成正式验收。
- 待确认：完整 Chat 全页面点击式 E2E、Composer 语音 GUI 路径、真实 Brave/Tavily 外网成功搜索和真实 MCP server live smoke 仍可补充。
