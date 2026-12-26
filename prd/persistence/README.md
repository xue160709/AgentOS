# 持久化

## 草稿与笔记

主窗口、独立项目聊天和工作台修改窗口分别保存未发文字及引用标识。重新打开时按原项目和对话找回，系统选择或粘贴的附件需要重选。文件已移动或失去访问权限时保留文字，并提示补选。草稿不会成为消息或进入模型请求。

统一搜索可以明确选择「个人笔记」或项目记忆。Bot 私有记忆从专属管理入口查看，按 Bot 与项目区分。保存后可查看原记录。有来源对话时可按原范围回查。

## 模块定位

持久化模块负责保存和恢复项目、线程、聊天 transcript、模型选择、Agent Mode 设置、桌面偏好和 Provider 设置，让 AgentOS 能跨重启延续长期工作。

## Bot 资料和聊天记录

[Bot 管理](design.md)在本机保存助手资料和已确认的记忆。私聊、项目聊天和群聊都沿用普通对话的保存、恢复、搜索及归档流程。复制助手只复制可编辑设置，产生新身份，原来的记忆和聊天归原助手。

## 当前已实现

- 工作区状态会归一化后保存到渲染层 localStorage 和 Electron 主进程 mirror。
- Workspace Session 会在状态变化时立即写入 renderer durable snapshot，并防抖写入主进程 mirror，降低退出竞态导致的新对话丢失风险。
- 工作区快照带 `workspaceRevision` 逻辑时钟；恢复时由 Workspace Snapshot Resolution 在 localStorage、JSON 和 SQLite 候选之间选择最新快照。
- 主进程保存 `chat-workspace.json`，并在 `sqlite3` CLI 可用时维护 SQLite 索引。
- 每个线程的聊天 rollout 会按线程和日期写入 JSONL。
- 聊天历史搜索索引与工作区恢复存储分离；索引异常不会阻断工作区 JSON/JSONL 恢复。
- 工作区恢复时会修正无效活动项目、活动线程和旧结构。
- 线程模型选择、sessionId、cwd、归档、置顶和特殊线程元数据会进入持久化结构。
- Agent Mode 设置、Claude Provider 设置、桌面偏好分别保存在独立 store。

## 用户流程

```text
1. 用户创建项目、线程或修改设置
   ↓
2. Workspace Session 立即写入 renderer 快照，并防抖保存到主进程
   ↓
3. 主进程写 JSON/SQLite/JSONL，History Search Index 刷新搜索索引
   ↓
4. 应用重启后按 revision / savedAt / 完整度恢复项目、线程和偏好
   ↓
5. 缺失路径被标为运行时状态，历史记录仍保留
```

## 还没做什么

- 持久化 acceptance 已完成正式验收状态同步；SQLite 可用性、JSON fallback、revision、空快照和搜索索引回归已有证据。
- 数据迁移策略需要随后续格式变化持续补 technical 与测试。

## 关键决策

- JSON 快照保留兼容与迁移入口，SQLite 作为紧凑索引和搜索加速。
- 独立设置 store 避免开发者清理工作区时误删模型、Agent Mode 或桌面偏好。

## 验收

- 验收契约与实现状态见 `acceptance.md`。

## 关联模块

- `workspace-session`：提供状态转换与防抖保存。
- `chat-agent-runtime`：保存 thread chatState、sessionId 和模型。
- `model-settings`、`agent-mode`、`desktop-shell-settings-release`：使用独立 store。
