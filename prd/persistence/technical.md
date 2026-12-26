# 持久化技术文档

## 未发输入和查询范围

`electron/composer-draft-store.ts` 将待写入版本在主进程合并，按窗口类别、项目或工作台及对话标识分开存入 `userData/composer-drafts`。主进程确定归属，正常退出时写完待处理内容。旧版单份草稿按上次选择迁移。`src/components/chat/composer-drafts.ts` 按版本处理切换和回执，重新通过当前窗口的读取接口还原项目引用。

`native/memory/src/desktop/search.rs` 按个人或授权项目检索。`electron/bot-profile-store.ts` 只返回当前范围的记忆，容量以 `canAddMemory` 表示，达到上限仍可编辑和删除已有记录。

## 配置、工作目录与历史

`electron/bot-profile-store.ts` 在 Electron userData 的 `bots/<UUID>/agent.json` 保存版本化资料和记忆，通过字段校验、版本检查和原子替换写盘。账号凭据由现有工具配置持有。私聊使用 `bot-workspaces/<UUID>/` 作为执行目录。两处都不保存聊天记录。

`chat-workspace-store.ts`、`workspace-mirror-policy.ts` 与 `src/chat-workspace-persistence.ts` 沿用普通聊天路径保存绑定、参与者及公开署名。旧线程无 Bot 元数据时按普通聊天恢复。主进程校验镜像来源和会话归属，写入排队和落盘期间的读取保持当前内存状态。

每个助手可保存 100 条记忆，单条最多 2,000 字符。每次按更新顺序取完整条目，装入内容最多 8,000 字符。项目范围同时核对 ID 与真实目录指纹。

## 代码入口

| 路径 | 作用 |
| --- | --- |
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
React 状态变化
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

- SQLite 不可用时应静默 fallback 到 JSON/JSONL，不阻塞主流程。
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
