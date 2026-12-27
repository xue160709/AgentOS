# 聊天与 Agent 运行时

## 在对话中查阅资料库

一般项目对话可以根据问题查阅[资料库](../file-context/README.md)中已对本项目开放的分组。记忆提供长期背景，资料库负责找出本轮可用的原文。系统按当前项目、对话类型和分组权限决定本轮范围，后续消息重新判断。

点输入框加号选「引用资料库」，或从资料库点击「询问 AI」。手动指定了资料时，当前回合只查这些文档或组。点回答里的来源或展开「已查阅资料库」可回看实际提供的原文。没有开放资料工具的旧会话仍可以获得本机检索的相关节选。

可在问题中写“本轮不要查资料库”。临时对话、明确的记忆隔离、Bot、群聊、旁聊、子对话、项目应用和后台任务不使用此入口。撤回读取权限不清除原对话上下文。

## 从自定义应用发起核查

[自定义项目首页](../project-app/README.md)可以把用户选择的内容交给模型、项目技能、指定的 Bot 或本项目对话。宿主先显示接收方和请求范围。默认仅返回当前调用的公开结果。选择已有对话用于续发，不会同时把历史交给应用。读取历史和允许使用工具是两项单独的决定。

核查时可以打开原生窗口，接着原有会话追问。普通发言留在当前聊天，明确选择把回复交回应用时才向原对象返回本轮内容。应用中的纯文字追问不接受附件。在原文确认采用前，应用应复核目标是否发生变化。

应用也能指定获准的 Bot 候选。主 Agent 根据议题选择参与者并分工，展示公开发言、分歧和总结。点名追问只交给被点到的成员。成员缺失或预算用尽时保留已经公开的内容，标明未完成原因。应用讨论不新增常驻记忆。

## 消息没有回音时

- 显示「这条消息还没发出」时，输入框保留原文。工具未准备好可点「管理工具」检查安装、连接或登录。上一句还在回答时，等它结束，或主动停止后再决定是否发送。
- 显示「暂时无法确认是否发出」时，先看同一对话的记录和已完成的操作。即使窗口没有收到回答，工具也可能已经执行。普通消息不会因为没收到回执就自动再发一遍。
- 回答只到一半或提示未保存时，先复制需要的内容。已完成的操作不会因停止而自动撤销。对话仍可继续使用，发送前请核对当前回答者。

## 恢复失败的提问

在失败消息旁选择「复制原文」或「恢复到草稿」。输入框已有文字时可以追加、替换或取消。替换前会再核对当前草稿，附件按提示重新选择。恢复后仍需手动发送。

修改原问题并重发会替换该条消息，移除后面的记录。若另一窗口已回复，保留原记录和修改的文字，可将修改转到草稿。带附件或资料、来自群聊或需要重新选择接收者的提问先回到草稿，文件和资料按提示重新选取。出现两份草稿时可先比较，选择保留或替换都不会立即发送。

## 选择长期助手

普通聊天可以直接输入。需要指定角色时，点输入框的「通用助手」并选一个 Bot。角色可使用当前设置，或在「Bot 管理」中指定工具和模型。工作中的助手不能切换。更换身份后保留可见历史，先前角色的私有执行上下文不会交给下一位。

请求助手记住某事时，收到的建议可在消息处打开、编辑并确认。也能在管理面板直接添加。可以限定在当前项目使用，或供这位助手跨项目使用。群聊不装入助手私有记忆。

## 新建群聊与邀请成员

侧栏「新建群聊」由通用助手主持。先选项目、2–3 位 Bot 和讨论问题。私聊中点助手名称选择「另开群聊」，当前助手会预选，不会把私聊带进新群。

若主持不可用，可从表单进入配置。暂离、配置或添加 Bot 后回到同一窗口，原项目、成员和议题仍在。主持失效时需明确重新选择。若有人不再可用，先核对剩余名单，仍有至少两位时可确认只邀请他们，也可以重新选人。明确放弃并确认才清空表单。结束讨论会保留公开记录，时间线与输入框说明后续接收者。重新邀请时可先核对原成员和本次共享内容。

建群时没有收到确认，保持原选择和议题可以「核对并重试」。这会核对刚才那场讨论。改名单或话题后，按钮会提示新建群聊，原讨论内容不会带进新群。离开原先的重试场景后，先在项目里找一找已经建立的讨论。

在主窗口的普通项目对话里说「和 Neon、Opus 交流一下」，或从输入框的「＋」选择「邀请成员讨论」。可以邀请 Bot 或模型，由当前助手主持。受邀者先各自回答，主持根据公开发言追问或总结。说「@Neon 继续」只请一位回答，「你们再聊聊」邀请全员继续，其他追问默认回到主持。

每轮只分享有限的已完成公开文字和本轮问题。讨论关闭工具，各临时请求单独统计 Token，成员不会自动出现在「最近」。需要持续推进时，从「管理讨论」选普通模型成员并转为[子对话](../workspace-session/README.md)。

## 主窗口旁聊与协作

用户可在普通项目对话旁使用其他 CLI 提问、投递消息、向指定线程求助，或邀请多个线程就同一目标讨论。主对话和旁聊各自运行、各自停止。协作仅处理文本，工具和自动修改文件均关闭。模型请求的实际用量计入全局和对应 CLI，单纯传信不产生模型调用。

| 模式 | 谁参与 | 结束条件 |
| --- | --- | --- |
| 同页群聊 | 当前主持与最多 3 位受邀 Bot 或模型 | 点名一位时由其直接回答，多位时由主持汇总或请用户决定 |
| 顺便问问（BTW） | 当前用户与所选模型 | 每次回答后可继续追问、追加草稿、转正或清空 |
| 传信 | 两个正式线程 | 投递后由用户决定是否回信 |
| 求助 | 发起线程与一个目标线程 | 来源拟题，目标回答，来源汇总 |
| 自主协作 | 主持线程与 2 至 3 个参与线程 | 按完成条件给出结论和证据，或交还用户决定 |

## Runtime 专用开发对话

Runtime 开发使用独立于普通对话信息架构的专用窗口：用户从 Project Runtime 或 Workspace Runtime 点击“用 AI 修改”进入，窗口固定当前 Runtime，不提供项目切换，并在窗口存续期间支持连续多轮 AI 修改。关闭窗口或主窗口“结束修改”只提交结束意图，不隐式取消仍运行的 Run；安全终态后由 Runtime 统一保存最新预览或进入失败恢复。

Runtime 开发对话仍复用现有 durable Thread、Transcript、多后端运行时、模型、权限、提问和 Diff，不建立第二套 Chatbot。Thread 持久绑定 Runtime scope：Project Runtime 使用项目与 `<project>/.agentos` 约束；Workspace Runtime 使用显式 Runtime root，不创建 synthetic Project、不改变 active Project。

开发窗口只列当前 Runtime 的开发记录，并支持关闭重开、恢复最近对话和草稿。开发记录不混入普通项目对话列表；全局搜索可以返回带 Runtime 名称与归属的结果，打开后仍进入对应专用窗口。

原始设计与技术合同见 [`chg-20260818-agent-command-channel@3`](../../changes/active/chg-20260818-agent-command-channel/design.md)，正式场景见 `ATDD-RUNTIME-DEV-301`–`306`。

## 项目 `.agentos` Runtime prompt（Change revision 3：Current / as-built）

Runtime system prompt 不是所有有效项目聊天的默认上下文。它只适用于独立项目 Chat 窗口发起的普通提交或编辑重提，以及项目主页「让 Agent 创建 Runtime 网页」按钮的 Main-owned 编排提交。路径固定为 `<project>/.agentos/`；它只约束创建或修改项目 Runtime 网页的组件、样式、脚本、资源、依赖及构建配置；Agent 的 cwd 仍是项目根，用户明确要求的非 Runtime 项目代码不被改写到 `.agentos/`。

- `runtimeRoot` 与 prompt eligibility 都由 Main 派生：前者只来自权威项目路径，后者只来自 IPC sender capability 或专用按钮编排；renderer 不能提供、覆盖或声明 `runtimeRoot`、prompt scope 或等价标记。
- 主窗口普通 Chat、Agent command、Website task、Task/Home managed run、Workspace/非项目请求和项目路径失效请求均不注入该 prompt。
- 创建按钮只能由 main-window capability 调用。它打开或聚焦对应项目的独立 Chat 窗口，在该窗口自动创建并选中线程并提交请求；主窗口不得创建或选中空对话。
- prompt 是路径约束而非写权限；run 后若 `.agentos/` 仍缺失而项目根出现疑似网页工程迹象，项目 Runtime 页面只显示目标路径提示，绝不搬运、复制、删除或自动重试。

状态：Revision 3 已实现，自动化 Development Check 通过；正式 GUI 验收尚未执行。验收场景见 [`acceptance.md`](acceptance.md)，技术数据流见 [`technical.md`](technical.md)。

## Revision 2（Accepted；实现已落盘，验收未执行）

本轮把应用内 Agent 指令通道扩展为 Main-owned 项目 Chat 事实源，并新增两个入口：每项目唯一的独立 Chat 窗口，以及经用户配对授权的网站任务。M0–M2 与 M3-01 均已实现，Project Chat broker 默认开启；正式验收尚未执行。

- 主窗口、独立窗口、应用内指令和网站任务复用现有普通项目线程、Transcript 与多后端运行时，不建立第二套 Chatbot 或任务历史。
- 一个 HTTPS Origin 最多绑定一个项目；授权网站可用 `agentos://v1` 唤醒 AgentOS，再由固定 HTTPS 一次性 Ticket 新建普通线程。
- 网站只收到 `accepted/rejected`，不能读取线程 ID、进度、Transcript、Diff、权限、提问或最终结果。
- 同一 thread 只允许一个 active run；不同 thread 可并行。Main 是 thread/run/session/diff/revision 唯一 writer，窗口只是 snapshot 投影。
- v1 权限模式保持当前 app-global 语义，由 Main 持久化和同步；每次 submit 捕获当时值，网站不能选择或提升权限。
- 发生可靠 Agent mutation 时进入共享实时预览；所有 potential write run 终态且源码稳定后，静态项目自动生成一次已保存预览。失败/取消不自动保存半成品。

完整已确认方案见 [`../../changes/active/chg-20260818-agent-command-channel/design.md`](../../changes/active/chg-20260818-agent-command-channel/design.md)，技术与网站协议见同 Change 的 `technical.md` / `protocol-v1.md`。本节描述计划状态，下面“当前已实现”仍是 as-built 事实。

## 模块定位

聊天与 Agent 运行时模块负责把用户输入、附件、模型选择、权限模式和项目上下文转成所选后端的请求，并把流式事件渲染为可追踪的对话时间线。

## 对话框中的工具、模型、思考强度与权限

四种工具均从本机启动。停用工具或本机程序失效时，可以阅读历史，在[模型与工具](../model-settings/README.md)恢复后继续，或主动改选。Claude Code 没有内置执行器。

主窗口、独立项目窗口和 Runtime 开发窗口共用输入框。点击当前模型，可以在同一个菜单里选择工具、账号下可用的模型及思考强度。改选后端后，用户选定模型才更新线程绑定。取消改选时保留原选择、草稿和附件。运行和审批期间锁定这些选择。Runtime 显示实际生效的权限和管理位置。

权限菜单先显示「智能」「询问」「只读」。自动编辑和完全访问放在高级权限中。智能优先使用工具能提供的自动审查，不支持的配置按询问执行。Runtime 开发窗口继承主窗口设置，智能和完全访问均收紧为询问。

点加号或输入 `@` 可以引用当前范围内的文件、对话和助手。主窗口还能查找其他项目和本机 CLI 的历史对话。选定对话后可以指定一条消息或最近摘录，预览后添加到草稿，发送前仍可移除。引用不会给来源线程发消息。

输入 `/` 按名称或中文描述查找常用操作、技能和当前工具上报的命令。主窗口已有普通会话支持 `/btw 问题`，只追加到旁聊草稿。四种工具都能使用 `/compact`，后面可以写希望保留的重点。原有消息仍然可读。

用户可拒绝单次操作，也可停止整轮。对话中断或取消时保留已生成的内容，时间线显示对应状态。上一轮失败且输入框为空时，可以恢复原文，检查后再发送。含附件时需要重新选择文件。文件回滚取决于工具能力。

支持调节思考强度时，输入区显示该工具与模型可用的档位。默认沿用工具或模型原有设置。只改强度会在原会话下一轮生效。重新打开时保留选择，换到其他模型或账号时不沿用原来的档位。

[四个工具的实际请求、回放和限制](../../changes/archive/2026/chg-20261224-recent-usage/verification.md)

## 执行过程与子代理

主对话按时间顺序展示思考、阶段说明、工具和子代理，最终答复单独阅读。点开思考可以看后端提供的文字或摘要。只收到开始、结束信号时，页面显示状态和耗时。工具可以分别检查输入与输出，同类成功操作可以收起，错误与拒绝保持可见。

选择子代理可以查看它收到的任务、自己的工具和回复，运行中也能打开。多名子代理可切换，窄屏可关闭详情回到主对话。面板不另发请求，原有授权与输入框保持有效。从「最近」重新打开主对话可以查看已保存的结果，子任务不单独出现在列表中。具备用量数据时，主窗口可查看这次对话和每轮回复的 Token 数。

[查看交互与不同状态](design.md) · [四端实跑与限制](../../changes/archive/2026/chg-20261224-chat-timeline/verification.md)

## 当前已实现

- Composer 支持文本、附件、slash command、`@` 文件搜索、子 Agent 联想和 macOS 语音输入。
- 提交聊天时会绑定线程、项目 cwd、权限模式、模型选择、sessionId 和必要上下文。
- 主进程按线程选择 Claude Code、Codex、Antigravity 或 DeepSeek Harness，转发 assistant、thinking、tool、subagent、activity、result、error、cancelled 等事件。
- UI 可以展示权限请求、Agent 提问弹窗、工具过程、thinking、文件 diff、上下文压缩边界和运行耗时。
- 切换线程模型时支持清空旧 session，并用简短 handoff context 交接历史。
- 运行时接入项目级 MCP server 配置、tool policy、状态探测和 `mcp__server__tool` 友好展示。
- 全局搜索设置可决定 Claude Agent 使用原生 Web Search，或将 `WebSearch` 路由到 AgentOS 内部 `web_search` Provider；当前 Provider 包含 DuckDuckGo HTML Search、Brave Search 和 Tavily，并支持 Provider 连接测试、API Key 池顺序轮询与可恢复错误分类。
- 助手可逐行生成可交互控件、计算结果、表格和图表。普通聊天可补充隔离 HTML 插图，原有 show-widget 仅可查看源码。

## 用户流程

```text
1. 用户在 Composer 输入文本或添加附件
   ↓
2. UI 创建或复用项目线程并提交运行载荷
   ↓
3. 主进程校验绑定和能力，再启动所选后端
   ↓
4. UI 按事件流更新 transcript、权限弹窗和运行状态
   ↓
5. 线程保存 sessionId、模型和最终消息
```

## 还没做什么

- Revision 2 的 Main broker、独立项目 Chat 窗口、Website Binding、deep link/Ticket 与 Runtime edit settle 均已实现并默认开启，但**全部尚未正式验收**。
- Revision 2 存在一处已确认的半迁移缺陷：thread 事实已迁给 Main 并关闭了 renderer 的 durable writer，项目生命周期与工作区偏好却仍留在 renderer，导致新建/移除/重定位项目与侧边栏归档/置顶不落盘。收口工单为 `FIX-WS-01` 与 `FIX-CHAT-01`（见 `changes/active/chg-20260818-agent-command-channel/`），完成前 M0 Gate 视为未通过。
- 聊天运行时 acceptance 已完成正式验收状态同步；流式、取消、权限、MCP 与 WebSearch 核心路径均已有单测、source audit、selector audit 或 smoke 证据。
- 端到端 UI 流式走查、权限弹窗、Composer 语音交互和 Generative UI 截图证据仍需沉淀为全页面点击式 E2E 脚本。
- WebSearch 的真实 Provider 可用性仍受第三方网络、额度和 bot challenge 影响；API Key 池用于在 Brave/Tavily 单个 Key 认证、配额、网络或服务失败时按顺序尝试后续 Key，真实外网成功搜索可作为 live smoke 后续补充。

## 关键决策

- Chat Run seam 负责事件折叠和竞态处理，React 页面和 Electron transport 不拥有这些规则。
- 主进程日志使用脱敏摘要，不输出 API Key、Token 或用户隐私原文。
- Claude Code 通过本机 CLI 连接项目 MCP，回传服务状态和权限请求。应用内搜索经当前会话转发，结束时释放连接和临时配置。
- WebSearch 默认可保留 Claude Code 原生能力；只有用户在全局设置切到 AgentOS Provider 时才注册内部 `agentos-web` 并 alias `WebSearch`。

## 验收

- 验收契约与实现状态见 `acceptance.md`。

## 关联模块

- `workspace-session`：提供线程生命周期和当前活动线程。
- `model-settings`：解析 provider/model 与图片能力。
- `file-context`：提供附件、预览和 `@` 搜索。
- `agent-mode`：提供项目指令、记忆、TODO 上下文、项目级 MCP server 开关覆盖与 tool policy。
- `desktop-shell-settings-release`：提供全局搜索设置页、preload/IPC seam 和 Provider Key 持久化。
