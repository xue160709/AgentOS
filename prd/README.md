# AgentOS 产品文档

## 项目概览

AgentOS 是面向本地项目与长期任务的 Electron 桌面 Agent 工作台。每个项目可关联多个本地文件夹并指定主文件夹。个人对话无需选择项目。应用把项目、线程、Claude Code、Codex、Antigravity 和 DeepSeek Harness 四种后端、文件上下文、模型配置、Agent Mode、首页卡片和长期任务编排组织在同一个工作区内。

本目录在 2026-06-23 基于产品代码和历史资料重建。2026-07-05 的模块验收快照覆盖 11 个模块和 124 个场景，115 项通过，9 项保留为真实环境人工确认。后续变更按各自的验收场景单独记录，避免把新旧范围合计或替代。

[产品架构与模型选择流程](architecture.md)

## 模块索引

| 模块 | 状态 | 产品文档 | 技术文档 |
| --- | --- | --- | --- |
| 产品总览 | 已实现，正式验收通过 | `agentos/README.md` | `agentos/technical.md` |
| 原生与 Web 项目首页 | 点项目名打开应用，点 ＋ 开始聊天。用 AI 创建或导入，接入开源库、Node、Python、本机服务与聊天组件。阅读和写作可分批导入，关联书桌和送出摘录分别确认 | [使用说明](project-app/README.md) · [交互](project-app/design.md) | [技术实现](project-app/technical.md) |
| 工作区与会话 | 无项目时直接进入个人对话，个人和项目各自保留草稿与历史。右栏按项目保留网页、文件预览和终端，顺便问问跟随对话。左栏按用途分组，可折叠合集并定位当前项目。父子与兄弟对话可以传信，跨项目创建保留来源 | [使用说明](workspace-session/README.md) · [交互](workspace-session/design.md) | [技术实现](workspace-session/technical.md) |
| 聊天与 Agent 运行时 | 回答支持流式组件和受限插图。项目应用可请求本轮结果、续问，或让主 Agent 在获准成员中组织讨论。三种窗口共用模型与权限菜单、命令和压缩续聊，可查看执行过程。主窗口可切换助手、暂存建群表单、确认结束或重新邀请成员。名单变化先确认。消息未发出、结果待核对和保存失败分别提示，冲突的修改可转回草稿 | [使用说明](chat-agent-runtime/README.md) · [交互](chat-agent-runtime/design.md) | [技术实现](chat-agent-runtime/technical.md) |
| 本地文件上下文与资料库 | 查找项目文件，链接本机文档和文件夹，按组授权 AI 查阅，按行号或 PDF 页码回查原文 | [使用说明](file-context/README.md) · [交互](file-context/design.md) | [技术实现](file-context/technical.md) |
| 模型与工具 | 自动识别本机工具，按需引导接入和测试。设置首页先展示工具连接、登录和可选型号，再展示用量明细，管理安装、版本选择、启停与下载恢复。Claude Code、Codex 和 DeepSeek Harness 支持兼容的个人模型，Antigravity 沿用自带模型 | [使用说明](model-settings/README.md) · [交互](model-settings/design.md) | [技术实现](model-settings/technical.md) |
| 持久化 | 个人资料与聊天存入 `~/.agentos`，首次启动保留原件并迁移。个人、项目、Bot 和群聊各有记忆范围 | [使用说明](persistence/README.md) · [交互](persistence/design.md) | [技术实现](persistence/technical.md) |
| Agent Mode | 启用前核对文件，关闭时可保留或预览安全撤销 | [使用说明](agent-mode/README.md) · [交互](agent-mode/design.md) | [技术实现](agent-mode/technical.md) |
| Home Plugin 数据卡片 | 已实现，正式验收通过 | `home-plugin/README.md` | `home-plugin/technical.md` |
| Task Home Plugin | 已实现，正式验收通过 | `task-home-plugin/README.md` | `task-home-plugin/technical.md` |
| 桌面外壳、设置与发布 | 已实现，18/21 通过，3 项人工确认 | `desktop-shell-settings-release/README.md` | `desktop-shell-settings-release/technical.md` |
| OmniUI 多模态融合与语音控制 | 按录音时的界面识别目标，核对模型提议、确认和回执 | [产品说明](multimodal-voice-control/README.md) · [交互](multimodal-voice-control/design.md) | [技术说明](multimodal-voice-control/technical.md) |
| Workspace Runtime | 创建失败可继续使用项目。修改窗口返回原任务，添加网页时区分单页和受支持的项目目录 | [使用说明](local-app-runtime/README.md) · [交互](local-app-runtime/design.md) | [技术实现](local-app-runtime/technical.md) |

## 变更记录

产品变更查看 [变更索引](../changes/INDEX.md)，正在实施和待补验的内容分别保存在 `changes/active/` 和 `changes/deferred/`。

## 历史记录

- `chg-20260818-agent-command-channel` Revision 2 已完成产品、技术、网站协议、Acceptance 计划和 Terra work orders 冻结；业务实现尚未开始，下一步是串行完成 M0 Main-owned Chat broker 与独立项目 Chat 窗口。
- `chg-20260825-local-app-tabs-runtime` 已按用户指示关闭并归档；关闭不等于正式验收，已知 GUI/Development Check 缺口保留在归档证据与根 TODO。
- 根 `TODO.md` 当前以后续正式 Acceptance 与真实 Electron 证据为入口；既有模块的正式验收事实继续以各自 `acceptance.md` 为准。
- 命令窗口接入 OmniUI SDK 0.4.0。可在当前界面预填项目和任务草稿、定位消息与文件、切换工具和调整设置。需要确认时先展示目标。打开即可输入，默认自动判断，输入 `/` 查找操作和项目技能。键入后切换目标需重新核对。主窗口在录音开始时记下目标范围，提交时核对页面、顺序和焦点，确认时复查对象及配置。见[命令窗口交互](multimodal-voice-control/design.md)和[多模态技术说明](multimodal-voice-control/technical.md)。
- 2026-12-18 已同步命令窗口的语音和文本处理、对象核对、投递反馈、快捷键、任务卡与模型凭据处理。变更记录见 [索引](../changes/INDEX.md)。

- 2026-07-05 完成 omni-ui 首版和命令窗口混合入口，支持自动、命令和聊天模式。原有场景见 [多模态模块验收清单](multimodal-voice-control/acceptance.md)。
- 全量正式验收已执行并回写 `acceptance.md`：当时剩余 `desktop-shell-settings-release` 的 close-to-tray、macOS 语音授权成功、macOS 语音权限拒绝 3 项人工确认，以及 `multimodal-voice-control` 的 live Provider、真实语音悬浮窗、权限拒绝、helper 异常恢复、真实打开应用、默认浏览器打开网页 6 项人工确认。
- 交互流程复查未发现新的阻断级状态机缺陷；剩余工作是把 Composer 语音/提交、权限弹窗、Generative UI、状态面板跳转、项目首页任务卡等全页面点击路径沉淀成可重复 E2E 脚本证据。
- Workspace 持久化已完成本轮架构加固：Snapshot Resolution、Workspace Session durability timing、History Search Index internal seam 和 workspace revision clock 已落地并通过正式验收状态同步。
- MCP 与 WebSearch 接入已完成主要实现与正式验收；真实 Brave/Tavily 外网成功搜索、真实 MCP server 进程/网络连通仍属于可选 live smoke，不作为当前通过门槛。

## 文档规则

- `prd/<module>/README.md` 描述产品状态和用户流程。
- `prd/<module>/technical.md` 描述实现细节、代码入口、测试与调试上下文。
- 原模块场景保留在 `prd/<module>/acceptance.md`。新变更合同见各自的 `ExampleMapping.md`，运行记录见对应变更的 `TODO.md` 和验收证据。
- `TODO.md` 是继续开发入口，未完成目标、阻塞和下步动作以 TODO 为准。
