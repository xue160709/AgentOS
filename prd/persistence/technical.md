# 持久化技术文档

## 启动与迁移

- [目录解析](../../electron/agent-home-paths.ts)在主进程读取启动环境。默认 `~/.agentos` 导入旧 profile，显式自定义空目录单独开始。`config.json` 预留格式版本。自定义主目录按路径隔离窗口缓存。仅重定向 userData 的测试实例使用旁置目录。
- [首次导入](../../electron/agent-home.ts)按清单在 `backups/import-<UUID>/` 留下原格式副本。复制时校验文件内容，排除凭据、浏览器数据、旧资料库索引与可再生成的项目进程及依赖。已有同名资料时停止。转换在同一文件系统的临时目录完成。`.home-import.json` 记录待发布目录，重启后按同一批次完成逐项改名。最终生成 `.home-v1.json`，清空聊天时保留。
- [会话转换](../../electron/agent-home-sessions.ts)在副本中更新 JSON、SQLite 和被引用正文的结构化路径，保留用户文字和外部路径。两类会话共用数据库，复制时携带 WAL，重写路径后检查数据库。未关联正文不加入索引。整体迁移主目录后按完成标记里的旧根更新路径。
- 主聊天由主进程保存。旧版窗口继续写普通对话的退出快照，Bot、群的私有身份不交给浏览器缓存还原。账号和工具配置继续使用 Electron 的 `userData`。

## 个人对话

[主进程](../../electron/personal-chat.ts)在已加载的工作区内准备个人归属和工作目录，不创建空线程。已有项目、线程及其选择不因加入个人入口而改写。创建时和使用前分别检查目录，拒绝被替换的路径和符号链接。清除聊天历史后重新准备空入口，并保持已清除记录为空。

## 未发输入和查询范围

`electron/composer-draft-store.ts` 将待写入版本在主进程合并，按窗口类别、项目或工作台及对话标识分开存入 `sessions/composer-drafts`。主进程确定归属，正常退出时写完待处理内容。旧版单份草稿按上次选择迁移。`src/components/chat/composer-drafts.ts` 按版本处理切换和回执，重新通过当前窗口的读取接口还原项目引用。

`native/memory/src/desktop/search.rs` 按个人或授权项目检索。`electron/bot-profile-store.ts` 只返回当前范围的记忆，容量以 `canAddMemory` 表示，达到上限仍可编辑和删除已有记录。

## 配置、工作目录与历史

`electron/bot-profile-store.ts` 将旧版单文件资料拆成 `bots/<UUID>/agent.json`、`AGENTS.md` 与 `memory/` 内的 `notes.json`，通过 `.pending.json` 恢复中断写入。创建时准备 `skills/` 和 `workspace/`，旧 `bot-workspaces/<UUID>/` 内容转入后者。账号凭据由工具配置持有。

`electron/group-homes.ts` 在工作区保存后及启动时从原线程生成 `groups/<ID>/group.json` 和 `memory/` 内的 `shared.json`。普通群使用请求 UUID，项目群使用项目与线程 ID 的组合摘要。最多保留最近 20 条公开总结和决定，重邀时从新轮次开始。群成员临时调用与用户的持久工作文件隔离。

`chat-workspace-store.ts`、`workspace-mirror-policy.ts` 与 `src/chat-workspace-persistence.ts` 沿用普通聊天路径保存绑定、参与者及公开署名。旧线程无 Bot 元数据时按普通聊天恢复。主进程校验镜像来源和会话归属，写入排队和落盘期间的读取保持当前内存状态。

每个助手可保存 100 条记忆，单条最多 2,000 字符。每次按更新顺序取完整条目，装入内容最多 8,000 字符。项目范围同时核对 ID 与真实目录指纹。

只读取助手公开资料时，[资料存储](../../electron/bot-profile-store.ts)按文件身份和版本复用至多 32 份副本。每次仍检查文件元数据，变更或损坏会重新判断。记忆不进入该缓存。

## 聊天正文与失败恢复

[工作区存储](../../electron/chat-workspace-store.ts)和[开发记录存储](../../electron/runtime-development-thread-store.ts)各持有独立的[单写队列](../../electron/chat-write-buffer.ts)。收到增量后更新当前视图并启动刷新计时，默认从第一笔待写内容起计 5 秒。后续分段合并到最新快照，不延后原计时。终态保存和退出刷新沿用同一条写入链。较旧的写入回调不覆盖较新的待写状态。失败后后续写入仍能继续。

[正文版本](../../electron/chat-rollout-files.ts)按序列化内容区分。未变且仍有效的正文可以复用。新正文先单独创建，按批并行写入，再提交 SQLite 索引。成功后回收本轮替换掉的旧文件，失败时只清理本轮新建文件。完整 JSON 快照单独尝试保存，数据库及其正文路径失败时可以用 JSON 恢复。两条路径都失败才上报保存错误。两个介质各自提交，不构成跨介质原子事务。

冷启动恢复会标明无人接续的回复、任务与步骤已中断。同一进程读取正在生成的历史时不做中断处理。阶段块标识、任务列表和公开发言归属随历史保留。新分支不继承分叉点后的任务或原生会话。

[退出清理](../../electron/shutdown.ts)同时发起两处刷新、聊天停止和其他清理。等待聊天事件结算后，各存储按自己的首次刷新进度再写一次。异步清理共用 5 秒上限。一处无回执不会阻止另一处保存或 CLI 收到停止请求。同步阻塞、持续故障与物理断电不在该时限保障内。

## 代码入口

| 路径 | 作用 |
| --- | --- |
| [项目路径](../../src/project-path.ts) | 主进程读回与渲染层恢复均按固定 ID `project-codex-ui-template` 过滤旧示例及其对话。路径名称不参与示例判定。回归见[项目选择](../../electron/settings-project-path.test.mjs)。 |
| `src/chat-workspace-persistence.ts` | 渲染层工作区状态归一化与 localStorage key。 |
| `src/workspace-snapshot-resolution.ts` | Workspace Snapshot Resolution：统一 revision、savedAt、完整度、空快照和 adapter 候选选择规则。 |
| `src/components/workspace-session.ts` | 即时 durable save、防抖保存、flush、clear、close 和 revision 推进时序。 |
| `electron/chat-workspace-store.ts` | JSON 快照、SQLite metadata、JSONL rollout、History Search Index internal seam。 |
| `electron/claude-agent-settings.ts` | Provider 设置独立 store。 |
| `electron/agent-mode-settings-store.ts` | Agent Mode 项目设置独立 store。 |
| `electron/desktop-preferences-store.ts` | 桌面偏好独立 store。 |
| `electron/main.ts` | 清理工作区/设置数据 IPC。 |
| `electron/workspace-session.test.mjs` | Workspace Session 保存时序、即时 durable snapshot 和 runtime-only 字段测试。 |
| `electron/chat-workspace-store.test.mjs` | SQLite/JSON 快照选择、revision 优先级、空快照和聊天历史搜索索引测试。 |

## 数据结构

- `ChatWorkspaceState`：项目、线程、活动选择、侧栏偏好和 `workspaceRevision`。
- `workspaceRevision`：跨 renderer localStorage、Electron JSON 和 SQLite metadata 比较快照新旧的逻辑时钟；旧快照缺 revision 时降级到 `savedAt` 与状态更新时间。
- `ThreadRow` / `ProjectRow`：SQLite 索引中的线程和项目摘要。
- `workspace_meta.workspace_revision`：SQLite metadata 中的工作区 revision。
- rollout JSONL：每条线程 transcript 的事件流持久化。
- `search_documents` / `search_documents_fts`：History Search Index 的 SQLite 普通表与 FTS 表，只服务聊天历史搜索。
- 独立 store 文件：`claude-agent-settings.json`、`agent-mode-settings.json`、desktop preferences 文件。

## 调用链路

```text
默认项目与开发聊天
  -> ChatBrokerCore 更新所属线程并通知窗口
  -> ChatWriteBuffer 合并流式状态，终态提交
  -> SQLite 索引及版本化正文 + 独立 JSON 快照
```

```text
兼容模式下的 React 状态变化
  -> WorkspaceSession.stage
  -> 立即写 renderer localStorage durable snapshot
  -> 防抖 flush
  -> window.desktop.saveChatWorkspace
  -> ChatWorkspaceStore.save
  -> JSON + JSONL + workspace_meta SQLite
  -> History Search Index 刷新 search_documents / FTS
```

```text
应用启动
  -> loadChatWorkspaceState
  -> renderer localStorage candidate + Electron mirror candidate
  -> Workspace Snapshot Resolution
  -> finalizeChatWorkspaceState / restoreWorkspaceSessionState
  -> WorkspaceSession.load 暴露给 AppShell
```

## 日志与调试

- 日常保存支持 SQLite 不可用时使用独立快照。迁移已有 SQLite 库时必须能读取并校验副本，失败时保留原数据并停止切换。
- 清理工作区数据会取消当前 Agent 请求并移除 workspace artifacts，但不删除 Provider/Agent Mode/桌面偏好。
- 快照新旧判断优先看 `workspaceRevision`；仅旧快照缺 revision 时使用 `savedAt`、mtime 和嵌套更新时间排查。
- 搜索结果异常优先看 History Search Index；恢复丢失优先看 Workspace Snapshot Resolution 与 `ChatWorkspaceStore.read`。

## 测试与验收

- 自动测试：`electron/workspace-session.test.mjs`、`electron/chat-workspace-store.test.mjs`。
- 间接覆盖：`electron/chat-run.test.mjs` 验证 chatState 中 session/model/diff 等状态更新。
- 本轮回归覆盖：新 JSON 快照覆盖旧 SQLite、revision 优先于 savedAt、空工作区保存不复活旧 SQLite、即时 durable snapshot、`pathMissing` runtime-only 变化不 bump durable snapshot、聊天历史搜索索引可替换。
- 验收契约：`prd/persistence/acceptance.md`。

## 边界情况

- 活动引用缺失时恢复为有效项目和线程。
- 保存前剥离 `pathMissing`，恢复后重新计算。
- JSON 仍是兼容快照和迁移输入。
- 空工作区快照保留 revision；带更新 revision 的清空快照不会被旧 SQLite 行复活。
- Workspace Session 只在剥离 runtime-only 字段后的 durable fingerprint 改变时推进 revision。
- 搜索优先 SQLite，失败后 fallback 到 JSON/rollout 扫描。

## TODO 对应项

- `TODO.md §14`：正式验收剩余人工场景、产品 backlog 重整和本轮持久化加固记录。

## 最近同步

- commit：`27851a1fcbd8e8a85b0892d8a5d30db5a17acc5f`
- 日期：`2026-06-24`
- 变化摘要：同步全量 `project-verify` 与交互流程复查结果；Workspace Snapshot Resolution、workspace revision clock、即时 durable save、SQLite `workspace_revision` metadata 与 History Search Index internal seam 已完成正式验收状态同步。
- 待确认：后续数据格式变化时继续补迁移测试和 technical 说明。
