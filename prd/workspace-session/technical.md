# 工作区与会话技术文档

## 个人对话的恢复顺序

[工作区恢复](../../src/chat-workspace-persistence.ts)先读取主进程和旧缓存，再由主窗口调用 `preparePersonalChat`。[个人工作区](../../electron/personal-chat.ts)通过工作区队列准备唯一的 `personal-home:default`，复用线程、草稿和历史机制。迁移或读取失败时不抢先写入空工作区。该内部标识从用户项目、文件授权和项目窗口中过滤。

## 资料库导航

[主窗口](../../src/components/AppShell.tsx)在统一侧栏提供资料库入口，导航历史记录页面身份。[工作区](../../src/components/AppShellWorkspace.tsx)接收已解析的来源定位，只让可用的普通项目对话接收手动引用，成功写入原草稿后才返回对话。定位目标不包含本机路径，内容由资料库重新读取。

## 侧栏和搜索别名

`src/components/sidebar-navigation.ts` 用登记过的合集身份归类项目，`AppShellSidebar.tsx` 负责折叠记忆和定位。`AppSearchModal.tsx` 匹配当前项目的用途名称与旧别名，重用原页面动作和旁聊可用性判断。文件、记忆和消息结果仍按各自的数据范围查询。

应用退出时停止最近对话的索引线程，等待退出回调结清在途查询。后到的用量仍写入收据，关闭过程中不再启动索引。

## Bot 与线程导航

`src/components/bots/BotWorkspace.tsx` 协调主窗口资料、切换、对话创建和导航。私聊由主进程分配内部工作区，`BotRail.tsx` 与 `navigation.ts` 按身份分组，项目链接复用原 threadId。`AppShellSidebar.tsx` 和 `AppSearchModal.tsx` 区分项目与私聊来源，`workspace-session.ts` 接收主进程快照并恢复当前选择。`bot-home:` 和 `group-home:` 由主进程创建。两类内部目录不参与普通项目管理、任务插件和微信通知。普通群用请求 UUID 定位工作目录和唯一线程，`BotRail.tsx` 展示普通群的原线程。项目群仍从项目树进入。见[资料迁移](../persistence/technical.md#启动与迁移)。

## 代码入口

| 路径 | 作用 |
| --- | --- |
| `src/components/types.ts` | `WorkspaceProject`、`WorkspaceThread`、`ChatWorkspaceState` 等 UI 状态类型。 |
| `src/components/workspace-session.ts` | 工作区状态恢复、项目/线程生命周期、即时 durable save、防抖保存和 revision 推进规则。 |
| `src/components/AppShell.tsx` | 工作区状态在 UI 壳层中的装配；通过 `workspaceSession.stage` 提交保存，不拥有双写顺序。 |
| `src/components/AppShellSidebar.tsx` | 项目、线程、Skill 与侧栏偏好展示。 |
| `src/components/AppShellWorkspace.tsx` | 工作区主内容区协调。 |
| `src/components/project-order.ts` | 项目排序规则。 |
| `src/chat-workspace-persistence.ts` | 渲染层工作区快照归一化。 |
| `src/workspace-snapshot-resolution.ts` | 快照 freshness、revision、完整度和空快照选择规则。 |
| `electron/chat-workspace-store.ts` | 主进程 JSON/SQLite/JSONL 持久化与搜索。 |
| `electron/workspace-session.test.mjs` | 工作区状态不变量测试。 |

## 分支关系和恢复

主进程由 `ProjectChatBroker` 在创建时写入 `creationSource`。同一项目记录 `parentThreadId`，跨项目只记录 `originThreadId`。邀请成员和给现有对话投递消息不会改动这些字段。普通子对话与成员接手使用限定的公开文字，旁聊转正保留已完成问答，分叉保留截至所选消息的记录。新会话不复制原生会话 ID。

`src/thread-family.ts` 在恢复时按上游关系迭代检查，解除自指、循环及项目不符的关系，保留有效后代和聊天记录。项目树只对当前可见的同项目线程分层。已归档或缺失的父项不会隐藏子项。`electron/workspace-mirror-policy.ts` 在旧工作区写入口校验受保护的关系和群聊记录，主窗口外的调用不能改写这些内容。

从旧消息分叉时清理后续任务列表、摘要和可复用的原生执行状态。显示用的历史子任务行不计入原提问的编辑起点。普通项目与独立开发窗口在预检和实际入队时检查起点，另一窗口已经追加记录时保留原记录和当前修改。

兼容模式下，重置会话失败时保留原提问、回答和编辑中的文字。刚得到新会话后立即追问时先等待本地保存完成，再发起续问。保存失败保留待发稿。收到确认时只清理提交时的对应版本，不能擦掉等待期间新写的内容。详见[聊天恢复](../chat-agent-runtime/technical.md)与[写入机制](../persistence/technical.md)。

## 跨项目线程与只读历史

`src/components/collaboration/` 处理选区、临时表单、模型选择、未读提示和记录展示。侧栏只订阅未读线程标识。协作 IPC 入口在 `electron/main.ts`，校验主窗口、来源框架与入口地址，并校验命令结构。临时上下文不会随协作记录落盘。

`ProjectChatBroker.createDiscussionThreads` 通过既有写入队列一次保存目标线程，保留目标项目、模型和纯文字消息，不拷贝原生会话标识、附件或工具调用。首次续聊沿用已有对话交接规则。旁聊临时会话只登记用量归属，原生索引按归属排除临时项。

## 数据结构

- `WorkspaceProject`：项目 id、名称、路径、时间戳、置顶和运行时缺失标记。
- `WorkspaceThread`：线程 id、项目归属、用途、Skill/task 元数据、时间戳、归档和 `chatState`。
- `WorkspaceSidebarPrefs`：侧栏收起、项目折叠和手动顺序。
- `ChatWorkspaceState.workspaceRevision`：工作区级逻辑时钟，由 Workspace Session 在 durable 内容变化时推进。
- `WorkspaceSession`：集中维护状态转换，避免 UI 分散修改不变量。

## 调用链路

```text
用户操作项目/线程/侧栏
  -> AppShell / Sidebar 调用 WorkspaceSession
  -> 生成新的 ChatWorkspaceState
  -> WorkspaceSession.stage
  -> immediate adapter 写 renderer localStorage durable snapshot
  -> debounce flush 调用 window.desktop.saveChatWorkspace
  -> electron/chat-workspace-store.ts 落盘
```

## 本机对话读取

- `src/components/RecentChats.tsx` 使用受限的 `listRecentChats` 和 `readRecentChat`。主窗口只提交受校验的筛选条件与不透明标识。专用窗口不能读取全机历史，文件读取限制在批准的本机目录。
- `electron/activity/service.ts` 的 `workspaceRows` 关联工作区与原生会话，保留隐藏线程的占位以避免原生副本重新进入列表。检索不传聊天正文。查询某条旧线程时才核对主回复摘要。
- `electron/activity/worker.ts` 和 `catalog.ts` 在工作线程中分批检索。来源适配器识别 Claude Code 的子目录、Codex 的父子边、DSH 的委派层级和 agy 的父会话。原生记录与收据均按工具和会话归属去重。
- `transcript.ts` 将只读记录转换为现有聊天组件使用的结构。已关联且原有子任务缺失时，按原生会话和有序回复摘要校验后补回展示。读取过程不改写工作区快照或下一轮提示。

## 日志与调试

- 工作区保存失败应观察 `saveChatWorkspace` IPC 和 `ChatWorkspaceStore.save`。
- 退出或重启后丢新对话应先检查 `WorkspaceSession.stage` 是否执行 immediate adapter、pending save 是否被 close flush、以及快照 revision 是否持续推进。
- 任务线程异常需同时看 `TaskHomePluginManager` 的 thread seed 与工作区合并逻辑。

## 测试与验收

- 自动测试：`electron/workspace-session.test.mjs`。
- 覆盖点：活动项目恢复、显式首页选择、线程归档、项目移除/排序/重定位、防抖保存、即时 durable snapshot、runtime-only 字段不触发 durable save、任务线程合并。
- 验收契约：`prd/workspace-session/acceptance.md`。

## 边界情况

- 活动线程缺失时回退到最新可见线程。
- 项目路径缺失不删除历史线程。
- 归档线程不参与默认活跃线程选择。
- `pathMissing` 不进入 durable fingerprint；仅路径、项目、线程、侧栏偏好或 transcript 等持久化内容变化时推进 `workspaceRevision`。

## TODO 对应项

- `TODO.md §14`：正式验收与产品 backlog 重整。

## 最近同步

2026-12-24 同步跨工具最近主对话与只读回放。版本信息见 [sync.json](sync.json)，实测范围见[回放验收](../../changes/archive/2026/chg-20261224-recent-usage/verification.md)。

## 右侧多标签工作区

AppShellWorkspace 按项目 ID 保存右栏状态，AppWorkspaceSidePanel 持续挂载工具实例。SideBrowser 使用按项目隔离的临时 Electron webview 分区，限 HTTP(S)，禁用 Node、预加载、下载和弹窗。SideTerminal 用 xterm 显示真实 PTY。主窗口主框架通过受限 IPC 创建终端，主进程从项目记录解析工作目录，以本机用户身份运行。关闭标签释放会话，刷新主窗口或退出不恢复。BTW 草稿仍按线程 ID 管理。

工作区把文件引用分派给 SideMedia。本地文件经主进程检查项目绑定和真实路径，按单个文件发放临时 URL，支持字节范围读取。PDF 使用原生查看器，本地 HTML 只允许内联脚本与样式及嵌入资源，远程网页通过隔离浏览器打开。终端向主进程传项目 ID 及文件夹 ID，由绑定记录解析启动目录。

WorkspaceFileActions 调用主窗口专用的 side:file-action。主进程按项目绑定、来源目录和规范化路径检查文件，媒体标签复用单文件预览授权。搜索结果传递文件夹 ID，避免同名文件混淆。
