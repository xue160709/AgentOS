# AgentOS 产品 TODO

> 2026-07-05 重整：原 agentic runtime 优化清单（§1–§13，全部完成）已归档到 `docs/archive/TODO-agentic-runtime-2026-06.md`。
> 本文件记录产品任务和验收入口。原模块场景见 `prd/<模块>/acceptance.md`，增量变更场景见对应的 `ExampleMapping.md`。
> [自定义界面联合 TODO](#自定义界面联合-todo)（2026-12-26） · 已完成，独立验收 34/34。开源前后端、Agent 调用、聊天组件、主 Agent 群聊与开发 Skill
> [新手走查待办](#新手走查待办)（2026-12-26） · [P0 项目与草稿](#p0-项目被锁或未发送内容丢失) · [P1 文件与消息](#p1-文件变更与消息去向) · [P2 资料与流程](#p2-资料查找与流程恢复) · [P3 导航与用词](#p3-首屏导航与用词)

## §1 项目概览

- [x] [项目首页与界面语音直达](changes/archive/2026/chg-20261231-voice-workspace/复测.html) · 128 项操作和 23 组口语已修复，5 组原有说法继续通过。[开发自检](changes/archive/2026/chg-20261231-voice-workspace/验证记录.md)覆盖双模式原话 312 次，未实测麦克风或在线模型。

- [x] [新手设置体验走查与修复](changes/archive/2026/chg-20261231-settings-ux/view.html) · 已归档。独立正式验收通过 7 组 13 个场景及 2 条新增项目补测。[验收记录](changes/archive/2026/chg-20261231-settings-ux/verification.md)

- [x] [取消首次向导，个人聊天与按需连接](changes/archive/2026/chg-20261231-personal-chat/view.html) · 修订 1，独立正式验收 10/10，4 项设计约束通过。[验收记录](changes/archive/2026/chg-20261231-personal-chat/verification.md) · `ed48e5999f41a79cc57f80cef5b932a8c1295c2d`

- [x] [AgentOS 个人主目录与旧数据迁移](changes/archive/2026/chg-20261227-agentos-home/TODO.md) · 新建 Bot 自动建立文件夹，普通群可独立创建。旧数据迁移、重开和续聊开发自检通过。[报告](changes/archive/2026/chg-20261227-agentos-home/view.html)

- [x] [侧栏搜索左侧打开语音指令，修复本机听写助手启动失败](changes/archive/2026/chg-20261227-sidebar-voice/TODO.md) · 61 项回归通过，原生助手已返回 ready。

- [x] [一次选目录识别项目应用](changes/archive/2026/chg-20261227-project-app-picker/TODO.md) · 单个预选，多个按名称点选，支持外部导入。
  - [x] 勾选显示在导航栏后，已识别的首页应用按应用名和其他页面并列。选中其他页面时不再同时高亮所属项目。18 项回归、类型检查和合成数据侧栏截图自检通过。
  - [x] 修复带二级菜单的应用保存后误报失败。临时工作区实际保存、重开和回读通过，保留菜单顺序、首页路径和对话设置的差异检查。工作区与项目页面回归 74 项通过。

- [x] [允许移除最后一个项目](changes/archive/2026/chg-20261227-remove-last-project/TODO.md) · 清空后可重新添加，开发自检后归档。
  - [x] 后续修正：保留侧栏，清空与首次设置分开。120 项自动化测试通过。隔离 Electron 渲染窗口使用临时数据和模拟桌面接口走查移除、重载、旧版空列表、记忆和资料库返回、全局设置、重新添加与首次引导。

- [x] [Agent Runtime 容错走查](changes/archive/2026/chg-20261227-runtime-resilience/view.html) · 7 条新手路径、四端 CLI、Bot、群聊与恢复。[25 项走查表](changes/archive/2026/chg-20261227-runtime-resilience/walkthrough.md) · [实施记录](changes/archive/2026/chg-20261227-runtime-resilience/TODO.md) · [开发自检完成，直接归档](changes/archive/2026/chg-20261227-runtime-resilience/checks.md)（未做独立正式验收）。
  - [x] 2026-12-31 [与 agy Carbon 联合审查并修复 12 项问题](prd/chat-agent-runtime/runtime-review-20261231.md)。覆盖跨窗口停止、回执与记录保存、过期确认、正文分段、任务续聊、文件差异和压缩中断。开发自检包含真实 Carbon 回合和离线 Electron 窗口。

- [x] [项目页面插件](changes/archive/2026/chg-20261227-page-plugins/TODO.md) · 情报中心与写作已外置，独立验收 6/6。

- [x] [OmniUI 0.4 与跨页导航](changes/active/chg-20261227-omni-discovery/TODO.md) · [增量验收 8/8](changes/active/chg-20261227-omni-discovery/verification.md)。100 条模拟终稿回放通过，20 项直达、19 项有条件、4 项需确认、8 项仅说明。未测真实麦克风和在线模型。

- [~] [阅读首屏与 Web 栏目](changes/active/chg-20261227-reader-web/TODO.md) · 金句等列表重开预览，新增人物、创意库、深读原文库、月度分析。合集含 23 个阅读栏目与写作。情报中心重启后复用已校验的前端构建，支持查看进度、取消重试和加载中切栏。23 栏打开已用隔离资料自检。[打开方式](prd/project-app/page-plugins.md) · 正式验收待办。

- [~] [网页归入项目](prd/local-app-runtime/project-pages.md) · 独立入口和设置已移除。已有网页迁入项目，保留原目录、修改会话与草稿。开发自检通过，未做独立正式验收。

- [x] [CLI 共用 Git](changes/active/chg-20261226-shared-git/TODO.md) · 自动检测与一键安装，开发自检通过。

- [x] [项目认知与对话检索](changes/archive/2026/chg-20261226-project-awareness/view.html) · 主窗口普通对话自动加载项目目录，按授权检索及协作。工作区 206 项、隔离副本 182 项开发自检通过，未独立验收。

- [x] [情报中心与项目导航](changes/active/chg-20261226-project-navigation/TODO.md) · 19 栏收纳，写作独立。支持自定义二级菜单、导航位置和新建对话开关。开发自检完成。[开发接口](src/project-app/navigation.md)

- [x] [本地资料库](changes/archive/2026/chg-20261226-library/view.html) · 已开发自检并归档。链接原件、分组授权、AI 主动查阅与原文回查。已支持图片预览、缩放与看图提问。[使用说明](prd/file-context/README.md) · [自检记录](changes/archive/2026/chg-20261226-library/verification.md)

- 工具形态：Electron 桌面应用（macOS 优先）+ Vite 5 + React 19 + TypeScript。
- 产品名称：AgentOS —— 面向本地项目与长期任务的桌面 Agent 应用。
- 2026-07-05 模块验收快照：11 个 prd 模块、124 个验收场景中 115 ✅ / 0 ❌ / 9 ⚠️ / 0 ⬜（`desktop-shell-settings-release` 的真实托盘/macOS 语音权限人工项；`multimodal-voice-control` 的 live Provider、真实语音悬浮窗、helper 异常恢复、真实打开应用与默认浏览器打开人工项）。
- 本节主线为 **omni-ui 多模态组件融合和语音命令窗口**。第一阶段可靠性修复见 [验收记录](changes/archive/2026/chg-20261217-voice-reliability/verification.md) 和 [540 句口语报告](changes/archive/2026/chg-20261217-voice-reliability/view.html)。这批增量检查与原模块的人工项分开计数。

## 持久化 Bot 与聊天

- [x] [聊天新手体验走查与截图对照](proposal/chat-ux-review/index.html) 已调整建群、群聊点名和等待提示、私聊入口与项目对话首屏。开发自检使用隔离的 Electron 窗口和离线模拟回复，未做真人测试或独立验收。

- [x] [自然语言添加 Bot](proposal/bot-creation/README.md) 已接入添加页、聊天和项目应用 SDK。开发自检通过，模型使用模拟 CLI，真实意图识别未验收。

- [x] 持久化 Bot、独立记忆、私聊、项目角色切换和群聊已完成。修订 1 正式验收 10/10 通过，已归档。[实测界面](changes/archive/2026/chg-20261226-bot-profiles/view.html) · [系统关联](changes/archive/2026/chg-20261226-bot-profiles/design.md) · [验收结果](changes/archive/2026/chg-20261226-bot-profiles/verification.md)

## UserBank 记忆与跨 CLI 接续

- [x] 桌面和四端统一调用 `agentos-memory`，本机库迁至 `~/.agentos/memory`，区分独立 DSH Skill 与宿主自动交接。

- [x] 修订 11 双仓实现与开发自检。userbank-core/cli 单独维护内核、命令和 Skill，AgentOS 锁定上游并打包。已验证隔离画像预览、工作记忆 Hook、长期记忆、AgentOS 管理页和本地测试包。[一页总览](changes/active/chg-20261226-userbank/view.html) · [开发证据](changes/active/chg-20261226-userbank/verification.md)
- [x] 0.5.1 本地增量。画像按需读取、遗忘待确认、Claude 原生设置与 DSH 接入。Claude Code、DSH 真实新聊天已核验。上游及打包待更新。
- [x] 记忆 → 个人 → 我的画像。支持新建、编辑与批量导入 Markdown，已用桌面窗口核验本机私有导入和重复跳过。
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

### 自定义界面联合 TODO

- [x] 2026-12-27 开发自检 · 项目授权原来按页面和权限重复弹窗，依赖清单把原生按钮挤出屏幕。导入时合并首页和已启用的内置页面，已导入项目首次需要授权时合并询问。按版本和目录记录，外部来源独立确认。明细折叠、正文滚动、按钮固定。通过 `npm run typecheck`、`npm run test:project-app`（253 项）、`node --test electron/project-pages.test.mjs`（4 项）和 `node_modules/.bin/electron scripts/verify-project-app-trust.cjs`（合成双应用、300 条依赖、确认与取消）。未做正式验收。

**已完成**　2026-12-26 · 联合任务 18/18，修订 1 的 34 项独立正式验收全部通过。受验快照 `c65fcf146010511bd70513a95b485b898c8eb4b3`。可直接查看[交付界面](changes/archive/2026/chg-20261226-project-app-sdk/view.html)、[两个论文示例](examples/project-app-sdk/README.md)和[前后端开源库试作](changes/archive/2026/chg-20261226-project-app-sdk/evidence/duration-chart.zip)。

**目标**　用户说「做一个论文研究工作台」，AI 能选用开源前后端处理资料，在页面上接入真实的 Bot、聊天和群聊，并把结果交回用户选中的段落。开发者可以分别选择用什么库、调用谁、怎样呈现结果。

**首个可验收场景**　沿用样稿中的论文选段「核查时间从 50 秒降至 34 秒」。Node.js 算出降幅，Web 页用开源图表库展示。选中数据让研究员 Bot 核查，在原位查看过程和结果，打开同一条原生聊天追问「能否说明准确率提高了？」，返回后确认保存为批注。切换视图不重复发送，选区已变时不覆盖新内容。原生页使用宿主控件和相同的合成资料复测。

**实现与来源**　[项目首页](prd/project-app/technical.md)保留原生模式，增加独立 Web 视图、依赖锁、受信任的后端和服务。应用通过 SDK 获得本轮公开结果，旧[指令通道](src/agent-command-channel.ts)沿用项目默认模型。五种形态来自「设计界面聊天与主 Agent Skill」会话（`codex://threads/01a2b23b-25ed-7560-8a4d-2623c8254265`），现均已接入执行与状态回传。

#### P0 · 先定两边共用的接口

- [x] **APP-01　应用与能力清单**　扩展 [应用契约](src/project-app/contract.ts)，旧 `api: 1` 仍走原生页，新应用可声明 Web 入口、依赖、服务和权限。两种界面都能查询当前可用的模型、项目 Skill、Bot、聊天目标、群聊、组件和后端能力，缺失时说明原因与可选替代。
- [x] **APP-02　每次调用能追踪到原对象**　由宿主记录应用版本、项目、业务对象及内容版本、调用 ID，按需关联任务、对话及本次请求或群聊轮次。定义订阅、补读、取消、重试和结果格式。覆盖等待输入、等待审批、运行、成功、部分失败、失败、中断、取消。重复点击只提交一次，迟到消息不改终态。
- [x] **APP-03　权限先于执行**　调整[加载与更新顺序](electron/project-app/engine.ts)，展示来源、目录、依赖和权限差异。授权前只做静态校验，授权后才安装或执行第三方构建代码。安装脚本、完整后端、外联、工具和系统安装分开说明与审批。宿主校验调用来源和范围，拒绝或撤权后停止相关操作并丢弃旧回包。应用只接收获准的公开内容，不暴露凭据、私有记忆、无关历史或完整桌面接口。

#### P0 · 并行开发并打通首个场景

接口先行。运行环境、聊天、开发指南与示例在隔离副本并行实现。首个场景打通直接执行与原生独立窗口后，补齐其他形态、群聊与服务，统一验证权限、兼容性与回退。

- [x] **WEB-01　应用结构与版本**　更新[源码检查](electron/project-app/source.ts)和[版本管理](electron/project-app/releases.ts)。支持多文件前后端、CSS、图片、字体和 WASM，按类型限制路径、大小与数量。依赖、虚拟环境、模型和用户数据分别存放，不打进源码快照。新版本启动成功才切换，失败保留旧版，回退不覆盖数据。
- [x] **WEB-02　前端开源库**　增加 Web 构建入口，支持锁定 npm 依赖和浏览器资源。复用独立分区的 WebContentsView，限制导航、外联和弹窗，提供专用 SDK 通道。保留原生 QuickJS 的限制，普通网页和外部深链不能借此读取聊天。
- [x] **WEB-03　Node.js 后端**　扩展[现有后端](electron/project-app/backend.ts)，支持多文件、ESM 与现有 CommonJS。按锁文件及运行环境复用安装结果，依赖变化重新核对。两个应用依赖不同版本的同一库可同时运行，安装失败可定位、可取消、可重试。
- [x] **CHAT-01　真实调用与无界面返回**　复用[文本任务](electron/project-app/tasks.ts)和[聊天 Broker](electron/project-chat-broker.ts)。支持模型、项目 Skill、指定 Bot、新建或继续已授权对话。带工具的 Agent 任务单独声明，按实际授权启用，旧文本任务继续禁用工具。返回本次公开流式消息、工具状态、最终文本或结构化结果。无界面调用由应用自行展示，仍保留宿主审批。
- [x] **CHAT-02　直接执行与独立窗口**　原位展示实际步骤、停止、重试、采用结果和继续追问。独立窗口可打开指定 Bot 或原对话；无对话的一次性任务转聊天时，预览要带入的内容，确认后只创建一次。关闭组件与取消执行分开处理。
- [x] **BUILD-01　让开发 AI 用得起来**　同步更新 [agentos-app-builder、类型与模板](src/project-app/catalog.ts)和[开发窗口注入](electron/agent-runner.ts)。按任务选原生或 Web、声明依赖、检查环境、申请安装、读取脱敏构建错误、修复并预览。为已有应用提供版本检查和不覆盖手写内容的升级路径。示例只使用当前真实开放的能力。
- [x] **FIRST-01　联合演示**　用自然语言从空项目生成上面的研究工作台，验证一次真实 Bot 回复、一次原对话追问和一次确认回写。再测拒绝授权、执行中切换页面、选区变化、安装失败回退。记录调用次数、消息归属和回写位置，模拟响应单独标记。

#### P1 · 扩展后端、聊天形态与群聊

- [x] **RUN-01　接入 Python、CLI 和本地服务**　按应用准备 Python 虚拟环境与锁定依赖。支持调用已有可执行程序、启动多个服务或连接已运行的 API。复用[进程管理](electron/local-app-runtime/supervisor.ts)，覆盖端口冲突、健康检查、日志、异常重启和退出清理。只停止自己启动的进程。用 Python 解析资料、CLI 转换文件和独立 HTTP 服务联测。
- [x] **RUN-02　长任务与大文件**　把超过当前 30 秒或 1 MB 单次调用限制的工作改为异步任务与受限文件引用。区分页面临时任务、宿主托管任务和持久对话。新任务离页默认后台继续，宿主提供停止入口，重连、重启时按实际存活状态恢复，不能继续的显示已中断，不自动重放有副作用的操作。
- [x] **UI-01　补齐聊天组件**　对照样稿实现侧栏对话、绑定段落或卡片的行内批注、可收起恢复的悬浮助手。与直接执行、独立窗口共用调用记录，支持配置上下文、尺寸、可见操作、主题和结果回调。验证输入草稿、焦点、滚动、附件、审批层与 Web 视图遮挡。
- [x] **GROUP-01　主 Agent 主持讨论**　复用[群聊编排](electron/collaboration/group-flow.ts)与[群聊运行时](electron/collaboration/group-runtime.ts)。传入主持人、获准候选、议题和选区，主持自主选人，显示分工、公开发言、分歧及结论。可在侧栏或独立窗口继续，点名只唤起目标成员。限制轮次和费用，成员失败保留已有成果并标明缺失，不把部分意见当成共识。
- [x] **BUILD-02　组件选用与示例**　为五种可见形态和无界面调用分别提供可运行示例。验证同一个 Bot 能切换形态，同一形态能换为群聊。让开发 AI 根据需求选择组件、订阅进度、处理取消并接收结果，无须用户手写 SDK 代码。

#### 联合回归与交付

- [x] **CHECK-01　权限与恢复**　并开两个项目，覆盖错投、越权读取、旧版本回包、Bot 归档、工具拒绝、重复提交、撤权、退出重开和卸载。确认无重复执行、跨项目串话、遗留自启服务或用户数据误删。依赖分目录不等于系统隔离，明确展示受信任后端的实际权限。
- [x] **CHECK-02　界面与兼容**　桌面和窄屏、浅色和深色逐一核对五种形态。回归旧首页、阅读与写作、项目指令通道、原生独立聊天和现有工作台。开发版与安装包分别检查依赖、路径、构建和回退。仅使用隔离目录和合成数据。
- [x] **CHECK-03　交付证据**　按 CLI 实际支持的能力，分列单元与模拟、真实模型、真实工具、实机窗口和正式验收。每项记录版本、步骤、结果与未测原因。原运行环境估算 15～26 人天。合并调用、后台、界面、群聊与跨版本回归后，按交付规模回估约 29～50 人天。详见[口径与实测](changes/archive/2026/chg-20261226-project-app-sdk/evidence.md)。

#### 已确认的产品选项

- 新版任务默认后台继续，离页后仍能停止。只返回本次结果，读取历史和使用工具分别授权。
- 五种形态全部交付，先接直接执行和独立窗口。主 Agent 在获准 Bot 中自主选人，不新增常驻记忆。
- 已按要求在独立正式验收通过后归档。[验收](changes/archive/2026/chg-20261226-project-app-sdk/verification.md) · [产品规格](changes/archive/2026/chg-20261226-project-app-sdk/product.md) · [场景](changes/archive/2026/chg-20261226-project-app-sdk/ExampleMapping.md) · [逐项清单](changes/archive/2026/chg-20261226-project-app-sdk/TODO.md) · [证据](changes/archive/2026/chg-20261226-project-app-sdk/evidence.md)

## 模型与工具

- [x] 四工具列表直显连接与账号状态、Codex 与 Antigravity 型号发现。独立验收通过。[界面](changes/archive/2026/chg-20261224-cli-account/view.html) · [验收](changes/archive/2026/chg-20261224-cli-account/verification.md)

- [~] [微信聊天](changes/active/chg-20261224-weixin/TODO.md) 微信主 Agent 已接项目、共享记忆、授权资料、任务与群聊，视频转 PDF 已改由 Video2PDF 项目新对话执行。[16 项独立模拟验收通过](changes/active/chg-20261224-weixin/verification.md)，待真实账号联调。

- [x] 四工具多版本发现、原渠道更新与下载恢复。5 项独立验收通过。[界面](changes/archive/2026/chg-20261224-cli-discovery/view.html) · [验收](changes/archive/2026/chg-20261224-cli-discovery/verification.md)


- [x] Token 用量复用本地缓存，刷新只解析新增或变化的会话。首次打开分批展示，刷新保留上次结果，修正 Codex 分支继承量。19 项开发自检通过，已核对本机近 7 天记录和 Electron 宽窄布局。[自检记录](electron/cli-activity.test.mjs)

- [x] **命令窗口** 打开即可输入，显示投递目标和去向。支持 `/` 查找操作及项目技能，换对话后保留草稿并暂停提交。开发自检通过。[实测界面](changes/archive/2026/chg-20261226-command-window/view.html) · [自检记录](changes/archive/2026/chg-20261226-command-window/verification.md)

- [~] **Gemini Live** 已接入全局设置和命令窗口。密钥管理、实时通话和项目操作已完成开发自检，待真实 Google 账号和设备实拨。[任务](changes/active/chg-20261224-gemini-live/TODO.md) · [自检记录](changes/active/chg-20261224-gemini-live/verification.md)

- [~] **MCP 工具连接 P0 + P1** 11 项均已实现并完成开发自检。推荐、链接、JSON 与手动配置均已接入，默认仅当前项目可用。4 个免登录服务实查成功。已补齐[当前聊天连接状态和列表重测](changes/active/chg-20261224-mcp/verification.md#mcp-current-connection)，待独立验收。[11 项 TODO](changes/active/chg-20261224-mcp/TODO.md) · [实机体验](changes/active/chg-20261224-mcp/view.html) · [验证记录](changes/active/chg-20261224-mcp/verification.md)

- [x] 侧栏「项目」标题行统一移除定位图标和重复的当前项目名，保留添加按钮和项目行选中高亮。普通项目、合集展开和折叠均已做渲染测试。
- [x] macOS 展开侧栏时，项目内容顶对齐。原生页与 Web 插件共用顶部 40px，空白处拖窗、控件可点。收起侧栏时给窗口按钮留安全区。隔离 Electron 自检覆盖展开、收起、再展开及两种页面的按钮和输入框命中，系统自动拖动未确认窗口位移。
- [x] 支持同一 Web 插件响应侧栏导航，未响应的插件保留重新挂载。情报中心同资料来源的普通栏目复用会话，「今天」先呈现正文再加载研究概况等。隔离合成资料验证，未测用户资料库。
- [x] 修复项目页收起侧栏后左上角菜单被窗口拖动区覆盖的问题。macOS 写作页已用鼠标坐标验证展开、收起、再展开。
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

## 项目聊天与网页首页任务

> 已被项目网页迁移取代。**工作台新手流程 P0 / P1**（2026-12-24）｜添加与信任、点击即打开、故障恢复与 AI 修改、后台提示、更新失败保留可用版本均已实现。V2 开发自检通过 301 项测试、18 条桌面场景和 4 项最小窗口检查。文件选择和 AI 使用测试替身，真实新手试用及独立验收未执行。[体验与验证](changes/active/chg-20260818-agent-command-channel/view.html) · [R6 清单](changes/active/chg-20260818-agent-command-channel/TODO.md)

> 已被项目网页迁移取代。全局设置 → 常规 → 侧边栏增加「显示工作台」，默认开启。类型检查和隔离 Electron 窗口自检通过，重新加载后保留开关状态，重新开启可见原工作台标签。

> 继续开发入口。产品验收契约只在对应 `prd/<module>/acceptance.md` 定义；TODO 不复制 GWT 场景，也不因代码自检自动勾选。
>
> 勾选图例：`[x]` 已完成且有证据；`[~]` 实现已落盘并通过自动化检查，仅卡在正式验收证据，**不是待开工**；`[ ]` 未开工或未决。

## 新手走查待办

2026-12-26 · AgentOS 0.1.17 · **开发与自检已完成 20/20**。按本次要求完成自检后交付。下方保留走查时的复现路径、处理范围与验收目标，勾选代表开发自检完成。未签发独立正式验收。

[实测界面与 20 项改动](changes/archive/2026/chg-20261226-first-use/view.html) · [逐项自检、命令和限制](changes/archive/2026/chg-20261226-first-use/verification.md) · [自检时的工作区快照](changes/archive/2026/chg-20261226-first-use/implementation.sha256)

[提交版本 055a0ce](https://github.com/xue160709/AgentOS/commit/055a0ce3b7261af70829431f5420c694fea58851) 沿用已锁定的 UserBank 0.5.0。归档摘要对应最初自检的工作区，包含当时并行开发的文件内容。分组提交时排除了无关修改，并让两份启动脚本兼容锁定版本，故有 15 个文件的摘要与归档不同。

P0 共 2 项，P1 共 6 项，P2 共 10 项，P3 共 2 项。使用 macOS 隔离项目、合成资料和模拟回复。UX-19、UX-20 涉及的真人理解与误入路径尚未测量。未使用已安装发行版、真实模型账号或微信服务，未写入真实资料源。

### P0 项目被锁或未发送内容丢失

- [x] `UX-01` **「让 AI 创建」失败后，项目连改名都被拦住**
  - **复现路径**　在未配置模型的环境中新建空项目「周末茶歇」，先通过「项目设置」改名并保存成功 → 首页「运行时 → 让 AI 创建」。修改窗口短暂出现后关闭，首页提示「正在处理前一次操作，请稍后重试」。重试两次后只改项目名，仍提示先停止任务并结束修改。重开应用后同一改名操作成功。
  - **具体解决**　打开窗口前检查本次创建实际使用的模型和权限。区分缺模型、已有任务、创建请求未被接受。失败或取消时关闭本次临时窗口，只释放本次操作占用的资源并刷新项目状态。确有任务时显示「查看任务」或「返回修改」，保留对运行中任务的保护。
  - **验收**　分别在无模型和窗口打开后提交失败两种情况下尝试创建，失败后均能立即改名，无需重启。修复配置后创建一次只产生一个任务。另开一个仍在运行的测试任务，确认失败清理不会取消该任务或绕开其保护。
  - **开发自检**　提交前检查模型、权限和项目占用。只释放失败操作占用的资源。 [实测与边界](changes/archive/2026/chg-20261226-first-use/verification.md#ux-01)

- [x] `UX-02` **普通聊天退出重开后，草稿和文件引用消失**
  - **复现路径**　在项目首页新对话及已有对话中分别输入不同文字，用「＋ → 引用项目文件」加入 Markdown 文件，均不发送 → 进设置再返回，草稿仍在 → 用 ⌘Q 退出并重开，回到原项目、原对话。已发历史还在，未发文字和引用已空。
  - **具体解决**　按本机用户、项目和对话分别自动保存草稿，新对话使用独立临时标识。仅在本机保存文字、旁聊追加内容和引用标识，退出前完成写入。恢复时重查文件权限和存在性。提交对应版本成功或用户主动丢弃后才清除。
  - **验收**　用两个项目、一个新对话和两个历史对话交叉编辑，输入后立即正常退出。重开逐一核对文字、顺序和引用。文件移走时保留文字并提示重新选择。发送失败可恢复，已发或已丢弃的草稿不再出现，未发送内容不进入消息历史或模型请求。
  - **开发自检**　按项目、窗口和对话保存未发文字及引用标识。 [实测与边界](changes/archive/2026/chg-20261226-first-use/verification.md#ux-02)

### P1 文件变更与消息去向

- [x] `UX-03` **开启 Agent 模式前看不到将写入哪些文件**
  - **复现路径**　在空项目点击右上角 Agent 模式开关，还没确认文件变更，应用已写入项目目录 → 进入设置 → 「常规 → 关闭 Agent 模式 → 确认关闭」。项目内仍有 2 个新增目录和 5 个新增文件，包括 `AGENTS.md`、`CLAUDE.md`、`SOUL.md`、`MEMORY.md` 和 `memory/daily/<日期>.md`。换成已有前两个文件的项目，开启后两份原文件都被追加内容。
  - **具体解决**　启用前按「新建 / 追加 / 不变」列出路径，允许展开差异，说明关闭后的保留规则，用户确认后再写入。关闭时分开提供「仅关闭」和「预览并撤销本次写入」。仅撤回可确认归属的未改动内容，存在后续编辑时保留并提示。写入中途失败时列出已改动和未完成的文件。
  - **验收**　空目录和含自定义文件的目录各走一次。取消后目录及文件内容零变化，确认后与预览一致，重复开关无重复段落。仅关闭保留记忆。撤销可还原原文件，不覆盖或删除后续编辑及无关文件。模拟部分写入失败，核对提示清单与实际改动一致。
  - **开发自检**　确认后才写入，关闭时可保留文件或预览撤销。 [实测与边界](changes/archive/2026/chg-20261226-first-use/verification.md#ux-03)

- [x] `UX-04` **「用 AI 修改」窗口切换对话时带入并覆盖另一段对话的草稿**
  - **复现路径**　工作台 → 「用 AI 修改」→ 在修改对话 A 写「晚间场增加一盏灯」但不发送 → 切到 B，仍看到 A 的文字且可发送 → 改写为「只检查插座」再切回 A，A 变成了 B 的文字。「新对话」也带入旧稿。走查中没有发生自动发送。
  - **具体解决**　沿用 UX-02 的草稿规则，增加工作台和修改对话标识。切换前保存原稿，切换后只加载目标稿。新对话初始为空，首条消息被接受后再绑定正式对话。延迟返回的读写结果只更新原对话。
  - **验收**　A、B、新对话各填不同文字，快速往返、关闭重开修改窗口、退出再启动，各自只出现自己的内容。只发送 B 时仅 B 收到一次请求，A 和新对话的草稿原样保留。
  - **开发自检**　工作台的 A、B、新对话使用独立草稿。 [实测与边界](changes/archive/2026/chg-20261226-first-use/verification.md#ux-04)

- [x] `UX-05` **已有可用的 Codex，新项目仍显示「没有可用模型」**
  - **复现路径**　在「周六读书会」用 Codex 成功对话 → 新建「小店海报」。输入框默认选中未安装的 Claude Code，发送不可用。展开模型选择，手动把后端切到 Codex 并选模型后，同一条消息能发出。
  - **具体解决**　区分「当前选择不可用」和「所有工具均不可用」。已有对话保留绑定，新对话依次检查项目默认、全局默认。默认不可用时直接列出可用候选，提供「切换到 Codex」等操作。在项目设置中允许设为默认，无需先开启 Agent 模式。切换前显示接收方与权限。
  - **验收**　仅 Codex 可用时，新项目最多一次切换即可发送，草稿不变。项目默认优先于全局默认，重开后仍生效。已绑定对话不静默改用其他工具，不提升权限。全部工具不可用时进入 UX-06 的配置引导。
  - **开发自检**　当前选择失效就列出候选。项目默认可独立设置，保留对话原绑定。 [实测与边界](changes/archive/2026/chg-20261226-first-use/verification.md#ux-05)

- [x] `UX-06` **首次配置写着「可选」，跳过后不知道怎样开始聊天**
  - **复现路径**　在没有安装任何工具的全新环境启动 → 「配置模型（可选）」显示「已读取已有模型配置」→ 跳过进入项目，发送被禁用 → 点「管理工具」。在 1100 × 720 窗口中首先看到 Token 统计，需要向下找工具。
  - **具体解决**　把「已读取配置」和「可用模型数量」分开。零可用时说明「可以先浏览项目，聊天需要连接一个工具」，并列「连接工具」「先浏览」。从聊天进入设置时定位到安装、登录或启用步骤，将用量统计放在配置操作之后。
  - **验收**　分别覆盖未安装、已安装未登录、已连接三种状态。前两种首屏能看见对应下一步，跳过仍可浏览。完成配置返回原项目，已输入内容保留，可发送并收到一次回复。可用时不重复引导配置。
  - **开发自检**　显示可用数量，提供连接工具和先浏览。工具与账号排在用量之前。 [实测与边界](changes/archive/2026/chg-20261226-first-use/verification.md#ux-06)

- [x] `UX-07` **新建群聊缺少主持模型，去配置后成员和议题清空**
  - **复现路径**　无可用主持模型时点「新建群聊」→ 选「阿禾」「小岚」，填写「读书会需要准备投影仪吗？」。主持栏仅提示检查模型、项目或对话，「发起讨论」不可用。关闭弹窗 → 管理工具 → 返回应用 → 重新打开建群，成员和议题已空。
  - **具体解决**　进入建群时就检查主持条件，在缺项旁提供「配置主持模型」。暂存目标项目、成员和议题，从配置或新建 Bot 返回时恢复原表单，重新核对成员是否仍可用。暂离时保留草稿，放弃时明确提示将清空表单。配置成功后由用户发起。
  - **验收**　保留两名成员和完整议题往返设置，配置成功后只需点一次「发起讨论」，仅创建一个群。取消配置不丢表单，成员已删除时只提示补选。明确放弃后再次打开为空，配置过程不发出消息。
  - **开发自检**　同一窗口暂存项目、成员和议题，明确放弃才清空。 [实测与边界](changes/archive/2026/chg-20261226-first-use/verification.md#ux-07)

- [x] `UX-08` **结束群聊后，下一条消息的接收对象悄悄变了**
  - **复现路径**　让主持和两名 Bot 完成一轮讨论 → 「结束群聊」。成员区和群聊图标消失，历史仍在，没有结束说明。离开再打开，发送「你们再聊聊，能不能先借？」，仅普通助手回答。
  - **具体解决**　结束前说明历史保留、后续仅普通助手回答。结束后在时间线留下分隔说明，在输入框旁持续标明接收方。提供「重新邀请原成员」，先核对成员和共享内容，再发起新讨论。
  - **验收**　取消结束仍可点名成员。确认结束并重开，结束位置与接收方仍可见。普通追问只产生一次助手请求。重新邀请后能继续讨论，成员只收到本次确认共享的内容，不含结束后的私聊或 Bot 私有记忆。
  - **开发自检**　结束前确认，结束后保留分隔和接收者。再次邀请需重新确认。 [实测与边界](changes/archive/2026/chg-20261226-first-use/verification.md#ux-08)

### P2 资料查找与流程恢复

- [x] `UX-09` **「加入写作素材」后，写作页仍提示去做同一个动作**
  - **复现路径**　在未关联书桌的「今天 → 情报日报」打开文章 → 「加入写作素材」，提示「已加入本项目素材」→ 「写作 → 我的草稿 → 新建文章 → 写作素材与引用」。列表为空，仍提示点「加入写作素材」，再点「去书桌」也找不到。走查到此停止，未实测「送到写作」或「加入待引用」的完整路径。
  - **具体解决**　将当前「加入写作素材」标为「存到本项目素材」，保存后提供「查看本项目素材」和「送到写作」。复用已有待引用清单，确认前列出目标、标题、摘录和来源。写作空态按未关联、已关联、待引用分别给出入口，能回到阅读来源再返回原稿。
  - **验收**　在未关联的情况下，用同一篇文章依次验证仅本地保存、取消传递、确认传递。前两种写作端无新增，第三种只出现一条可回查的已确认摘录，不含私人笔记。重复操作不重复添加，手动插入前不改正文，返回后原草稿仍在。
  - **开发自检**　先在来源项目保存，确认目标与摘录后才加入写作的待引用清单。 [实测与边界](changes/archive/2026/chg-20261226-first-use/verification.md#ux-09)

- [x] `UX-10` **两个「我的书桌」分别显示 1 篇和 0 篇，像是收藏丢了**
  - **复现路径**　在两个书桌均为空且未关联时，打开「今天」的一篇文章 → 加入书桌并写笔记 → 「阅读工具 → 我的书桌」看到 1 篇 → 切到左侧独立项目「书桌」，同名页面显示 0 篇。回「今天」仍可看到原文和笔记。
  - **具体解决**　在收藏按钮、成功提示、书桌标题和空态标明「今天的书桌」「书桌项目」或「已关联书桌」。提供「返回来源项目」和已有的[关联资料与书桌](integrations/intelligent-pages/README.md#把几个项目放在同一张书桌上)入口。确认前列出参与项目、复制范围及解除关联后的保留规则。
  - **验收**　未关联时两个数量可不同，用户能看出各自范围并找回原笔记。在确认页取消后不共享。确认关联后双方可见同一收藏和笔记，重复关联不重复导入。解除后原项目的收藏与笔记仍可读，未授权项目始终不可见。
  - **开发自检**　标明当前书桌、独立项目与已关联书桌，关联前说明复制范围。 [实测与边界](changes/archive/2026/chg-20261226-first-use/verification.md#ux-10)

- [x] `UX-11` **「全部项目」能搜到其他项目的消息，却找不到同一项目的文件**
  - **复现路径**　在项目 B「小店海报」放入 `文案.md` 并创建一条含「试喝通知」的对话 → 切到项目 A「周六读书会」→ 搜索 → 项目选「全部」。搜「试喝通知」有结果，搜 `文案.md` 在「全部」及「文件」均无结果。标题或空态仍指向 A。切到 B 能找到该文件。
  - **具体解决**　标题、搜索请求、结果和空态共用同一项目范围。选「全部」时只查有权限的项目，文件结果带项目名和相对路径，点击后进入其所属项目。某项目读取失败时保留其他结果，并说明未完成的范围。
  - **验收**　A、B 各放一个同名文件，另在 B 放一个独有文件。搜全部时同名返回两条、独有返回一条，逐条打开路径正确。限定 A 后不出现 B 的结果，快速切换不会混入旧结果。无权访问的项目不显示文件名或摘要。
  - **开发自检**　按选定项目范围查文件，结果带项目名和相对路径。 [实测与边界](changes/archive/2026/chg-20261226-first-use/verification.md#ux-11)

- [x] `UX-12` **文件搜索只匹配名称和路径，用户按正文查找会得到空结果**
  - **复现路径**　在「周六读书会」的 `活动安排.md` 正文写入「投影线」，路径和文件名不含该词 → 「搜索 → 文件」搜「投影线」无结果，搜「活动安排」能找到。聊天中提过同一词时，「消息」里有命中。
  - **具体解决**　先把搜索框和空态明确写为「按文件名或路径搜索」，说明未搜索正文，提供打开文件后查找正文的入口。此项不要求建立全文索引或扩大文件读取权限。
  - **验收**　用文件名、目录名和仅出现在正文中的词分别查找。前两种能定位文件，第三种明确说明范围并可转到文件内查找。消息命中标为消息，不误标为文件正文命中。
  - **开发自检**　统一搜索按名称和路径。打开单个文本预览后可查正文。 [实测与边界](changes/archive/2026/chg-20261226-first-use/verification.md#ux-12)

- [x] `UX-13` **记忆页、Bot 记忆和统一搜索对「全部」的解释不同**
  - **复现路径**　「记忆 → 个人 → 笔记」保存「通知格式」，记忆页可搜到，统一搜索选「全部项目 → 记忆」却无结果。再给阿禾保存仅限本项目的「每周五确认投影线」，在 Bot 内能看到，主记忆页的「全部记忆」里找不到。
  - **具体解决**　列出个人、当前项目、指定 Bot 三种来源及可见范围。统一搜索可显式选择个人笔记。Bot 私有记忆保留独立入口，未纳入时说明范围并提供前往对应管理页的路径。保存后显示位置和「查看原记录」。
  - **验收**　选个人来源可找到「通知格式」并打开原笔记。选原项目和阿禾能找回该条记忆、追溯原对话。换项目、换 Bot 或进群聊均不暴露受限内容、摘要或命中数。无匹配和未搜索该来源有不同提示。
  - **开发自检**　个人笔记可从统一搜索打开原记录。Bot 私有记忆在独立管理页查询。 [实测与边界](changes/archive/2026/chg-20261226-first-use/verification.md#ux-13)

- [x] `UX-14` **从独立修改窗口去设置，返回时只剩「结束修改」**
  - **复现路径**　工作台 → 「用 AI 修改」→ 独立窗口写一段未发文字 → 「管理工具 → 返回应用」。主窗口回到网页预览，显示「可以继续修改」和「结束修改」，再次打开工作台仍是预览。用 macOS 切换窗口快捷键才找回原窗口和文字。
  - **具体解决**　进入设置时记录来源窗口、工作台和修改对话。返回时优先聚焦原窗口，主窗口同时提供「返回修改窗口」。窗口已关时按当前任务状态恢复原对话或说明已结束，避免重复创建窗口和任务。
  - **验收**　分别从主窗口、修改窗口进入设置，返回各自来源。两个工作台并存时回到正确对话，原稿及网页勾选状态不变。原窗口关闭后，任务进行中能回到原对话，已结束则提示结果。连续点击返回不产生重复窗口。
  - **开发自检**　保留来源工作台和对话，运行中可返回，已经结束会给出提示。 [实测与边界](changes/archive/2026/chg-20261226-first-use/verification.md#ux-14)

- [x] `UX-15` **添加本地网页时，单个 HTML 页面被报成「没有找到网站」**
  - **复现路径**　「工作台 → 添加本地网页项目」选择只有 `index.html` 的文件夹 → 提示「这里没有找到可打开的网站」，展开技术详情才看到缺少 `package.json`。用包含 `package.json` 和 `dist/index.html` 的对照目录则能打开相同页面。
  - **具体解决**　选择前展示当前支持的目录示例。检测到单页时明确写出「找到了 index.html，当前需要包含 package.json 的项目目录」，提供「重新选择」「查看支持的结构」。本项只调整识别提示和返回路径，单文件直接运行另行评估。
  - **验收**　分别选择空目录、单页目录、可识别项目，三者首屏反馈可区分。单页可直接重选，不改目录、不安装依赖。可识别项目仍先征得信任，打开后切回聊天再返回，页面操作状态保留。
  - **开发自检**　区分空文件夹、单页和受支持的项目，提供重选与目录示例。 [实测与边界](changes/archive/2026/chg-20261226-first-use/verification.md#ux-15)

- [x] `UX-16` **合集缺一个资料目录，其余 19 个项目也无法导入**
  - **复现路径**　全新环境 → 「新增项目 → 导入阅读与写作合集」→ 选择合集、newAgentOS、HCI 知识库三个测试目录，暂不选 new-hci。「开始导入（20）」仍不可点。补齐后 20 项均可导入。
  - **具体解决**　按项目检查实际依赖，分别列出可导入、缺资料和已存在的项目。仅缺 new-hci 时提供「先导入 19 项」，标明 HCI 待补。保留目录选择，再次导入只补缺项，沿用逐项目授权和重复检查。
  - **验收**　仅缺 new-hci 时新增 19 项，补齐后只新增 HCI，第三次新增 0 项。另用空白环境仅缺 HCI 知识库，确认同时依赖它和 newAgentOS 的「本体」不会被误导入。未授权的资料内容不读取，取消授权后能重新进入，资料源无写入。
  - **开发自检**　按每项实际依赖预览。补齐资料时只新增缺项。 [实测与边界](changes/archive/2026/chg-20261226-first-use/verification.md#ux-16)

- [x] `UX-17` **工作台的错误提示遮挡窗口按钮，切页后仍停在顶部**
  - **复现路径**　按 UX-01 触发创建失败 → 查看窗口左上角。红色提示与 macOS 窗口按钮重叠。点「重试」仍是同一提示，切到记忆页后仍挡在上方。
  - **具体解决**　将错误放到发起创建的区域，避开系统控件。显示失败原因和当前可做的操作，按情况提供「配置模型」「查看任务」或「重试」。离开项目时收起，返回时按实际任务状态更新。
  - **验收**　在 1100 × 720 窗口下分别触发缺模型、任务占用和临时失败。文字完整、操作可点击，按钮通往正确位置。切到记忆页和其他项目均不残留，恢复成功后旧提示消失。
  - **开发自检**　错误出现在创建按钮附近，按原因跳配置、权限、任务或重试。 [实测与边界](changes/archive/2026/chg-20261226-first-use/verification.md#ux-17)

- [x] `UX-18` **聊天发送失败后，输入新稿就找不到恢复原文的入口**
  - **复现路径**　在普通聊天中用本地模拟工具让一次发送失败，看到「恢复原文重试」→ 输入第二段文字，恢复入口消失，清空新稿才重新出现。
  - **具体解决**　把「复制原文」「恢复到草稿」放在失败消息旁。已有新稿时提供追加、替换和取消，说明附件是否需要重选。恢复内容后由用户决定是否发送。
  - **验收**　失败后写新稿仍可找回原文。取消和复制均不改新稿，追加保留两段文字，替换前需确认。恢复不会自动发送，手动重试只提交一次，切换对话不会把失败原文带走。
  - **开发自检**　失败消息旁保留复制与恢复操作。可追加、确认替换或取消。 [实测与边界](changes/archive/2026/chg-20261226-first-use/verification.md#ux-18)

### P3 首屏导航与用词

以下两项是基于走查的设计建议，复现路径用于定位界面，效果需由新手试用验证。

- [x] `UX-19` **首次使用时，发起对话、管理 Bot、打开工作台等入口同时争夺注意力**
  - **复现路径**　新建首个项目并发起一次对话 → 观察左栏的「新建群聊、Bot 管理、记忆、微信聊天、工作台、添加本地网页项目、新对话、搜索」→ 导入合集后再次寻找刚才的项目和对话。
  - **具体解决**　按聊天、项目、资料、工具分组。首屏突出当前项目和「发消息」或「连接工具」，保留最近对话。群聊、Bot 管理和外部连接放入对应分组。合集允许整组收起，保留当前项目定位。
  - **验收**　在仅有一个项目和已导入 20 个项目的环境各走一遍。请未接触产品的试用者在无口头提示下选项目、提问、收到回复、保存一条笔记，重开后找回原对话和笔记。记录首次走错的入口，并确认原有高级操作均可到达。
  - **开发自检**　按用途分组。大合集可折叠，点击当前项目能重新定位。 [实测与边界](changes/archive/2026/chg-20261226-first-use/verification.md#ux-19)

- [x] `UX-20` **BTW、Runtime 等名称难以从字面判断用途**
  - **复现路径**　从聊天打开旁聊，再到项目首页「运行时」和工作台「用 AI 修改」，对照输入框中的工具、模型、权限与设置页 Token 用量。记录哪些标签没有说明点击后会做什么。
  - **具体解决**　旁聊入口用「顺便问问」，项目首页按状态用「创建项目界面」「打开项目界面」「继续修改」。保留原命令和技术别名供搜索。次要参数收进详情，发送对象、有效权限、文件变更和共享范围在操作前保持可见。
  - **验收**　在 1100 × 720 窗口下能辨认当前项目、接收方和权限。试用者能说出旁聊是否打断主任务、创建界面会写到哪里。旁聊带回后原稿保留且不自动发送。旧命令仍可用，模型详情和用量仍可查看。
  - **开发自检**　使用“顺便问问”和“创建项目界面”等名称，保留 BTW、/btw 和 Runtime。 [实测与边界](changes/archive/2026/chg-20261226-first-use/verification.md#ux-20)

## 新发现

- [~] **输入框通用指令**（2026-12-26）｜主聊天 `/` 首位固定 `/goal`，其次为 `/btw`，新对话提示旁聊条件。项目和 Runtime 保留作用域。Claude 透传目标命令，agy 按会话声明启用，Codex 与 DSH 先使用目标提示。类型检查和 67 项开发测试通过。四端原生跨轮续跑未验收。

- [x] **输入框与 Runtime 权限**（2026-12-24）｜收纳 CLI、模型和思考强度。权限常用三档，保留高级选项。主窗口支持跨项目和本机 CLI 对话引用，独立窗口保留原作用域。四个 CLI 的 `/compact` 均完成真实压缩续聊。757 项回归通过，权限按协议自检，未做独立正式验收。[实测界面](changes/archive/2026/chg-20261224-composer-runtime/view.html) · [验证记录](changes/archive/2026/chg-20261224-composer-runtime/verification.md)

> 已被项目网页迁移取代。唯一工作台的「关闭工作台」点击失效（2026-12-24）｜侧栏菜单覆盖窗口拖拽区，已将菜单整体设为 no-drag。Vite 构建及 window-chrome、desktop-seam、chat-workspace-store 共 38 项测试通过。隔离 Electron 验证右键与「…」菜单的计算样式，从「…」点击后界面与主进程均为 0 个工作台。自动点击绕过系统拖拽判定，已安装应用的原生鼠标操作待复核。

- [~] Runtime 开发窗口销毁异常（2026-11-18）｜清理时改用预存的窗口内容 ID，避免访问已销毁的 BrowserWindow；窗口生命周期回归及相关自动化测试通过，原项目的真实桌面点击路径尚待复核。截图中的“缺少 package.json”原因尚未确认，当前该文件存在。

- [~] 数据卡片 Skill 加载（2026-11-18）｜修正内置 `a2ui-project-home-panel` 扫描和打包路径，外部项目自动发现与展开测试通过；已配置打包为外部资源，实际安装包和桌面 Agent 运行仍待复核。

- [~] 数据卡片创建消息发送（2026-11-18）｜修正项目 Chat 服务开启时误创建旧式会话，改由服务创建并保留卡片生成模式；typecheck、相关 broker 与 IPC 测试 57/57 通过。真实桌面从添加卡片到 Agent 生成卡片的流程仍待复核。

- [x] 网站连接设置页优化（2026-12-24，开发自检）｜补齐首次连接引导、网站和项目核对、配对确认、打开项目对话、断开确认与失败重试。修复项目对话关闭时访问已销毁窗口的异常。覆盖 `ATDD-PAIR-201/202/203`、`ATDD-UX-201` 和 `ATDD-A11Y-201` 的网站连接场景，保留原授权、回执和已有对话。基于 `1493afc` 加本次改动，`npm run typecheck`、Vite 构建、`npm run test:electron`（631/631）、`electron scripts/verify-voice-window.cjs --website-bindings`（10/10）及 Markdown Reader 本地配对联调（4/4）均退出 0。本地差异、截图和日志在 `test-results/website-connections/`，未签发整包验收。
  - [ ] 现行回执包含会话编号、任务进度和回复内容，与 Revision 2 早期约定有差异。界面已按实际行为告知，协议与文档仍待单独核对。

## 1. 项目聊天与网页首页变更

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
> 已被项目网页迁移取代。`GUI-REG-02`｜复验网页工作台打开时侧栏菜单的右键与“…”入口，确认菜单完整显示、操作可点击，并检查窄侧栏；已调整菜单位置，尚缺 Electron GUI 实测。

> `LATER-01` 已被 Revision 2 的“项目首页独立 Runtime 页”取代，不再跟踪。

## 3. 验证与文档状态

- [x] 业务实现完成后进入 `project-verify`，由独立 `quality_verifier` 逐条验证 `prd/local-app-runtime/acceptance.md`（2026-08-25 首轮：10/16 通过、6/16 待补证据、0 失败）。
- [ ] 正式验收通过后，才能把 Acceptance 标记为正式通过并更新模块总体验收状态；已实现的 Revision 4 开发事实已同步为 Current/as-built。
