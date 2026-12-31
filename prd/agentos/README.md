# 产品总览

## 模块定位

AgentOS 支持独立的个人对话，也可以围绕本地文件夹组织项目协作。

## 当前已实现

- 打开即可进入[个人对话](../workspace-session/README.md)。项目文件、卡片、项目任务和 Agent 模式在选定项目后使用。
- Electron 主进程负责本地文件、Agent 运行、桌面偏好、语音和更新等原生能力；渲染层通过受控 preload API 调用。
- UI 支持中文和英文，产品元数据、设置、About 和发布信息共用应用配置。
- README、OpenSpec 基线和代码模块已形成一致的 10 个产品能力边界。

## 用户流程

```text
1. 用户打开 AgentOS
   ↓
2. 恢复上次工作位置，首次打开进入个人对话
   ↓
3. 输入问题，按需连接工具，确认后发送
   ↓
4. 需要项目文件时添加或打开项目，在项目内继续工作
```

## 还没做什么

- 产品级 PRD 已补齐并完成正式 `project-verify` 状态同步；剩余未验收项集中在桌面托盘和 macOS 语音权限人工确认，不在产品总览模块内。
- 当前 `TODO.md` 仍偏 agentic runtime 优化，需要后续整理成产品 backlog。

## 关键决策

- 以本地文件夹作为 Agent 的运行边界，避免把项目资料搬离用户机器。
- 原生能力集中在 Electron 主进程，渲染层只拿到命名能力，不暴露通用 IPC。

## 验收

- 验收契约与实现状态见 `acceptance.md`。

## 关联模块

- `workspace-session`：承载项目与线程工作区。
- `desktop-shell-settings-release`：承载桌面宿主与原生能力。
- `chat-agent-runtime`：承载 Agent 运行主链路。
