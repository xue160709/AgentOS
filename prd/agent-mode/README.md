# Agent Mode

## 模块定位

Agent Mode 模块把一个本地项目初始化为 Agent 可以长期协作的工作空间，维护项目级指令、身份、记忆、TODO 模式和运行时上下文注入。

## 当前已实现

- 可按项目路径保存 Agent Mode 启停、TODO 模式、USER/IDENTITY 文案、项目默认模型和 Skill 模型覆盖。
- 启用前预览 `CLAUDE.md`、`AGENTS.md`、`SOUL.md`、`MEMORY.md` 以及每日记忆的目录和文件。按项目设置处理可选的 `TODO.md`。确认后才写入，取消不改文件。
- 已有自定义内容会保留。关闭时可仅关闭，也可先预览撤销，后续编辑过或归属不明的文件会保留。部分写入失败时按文件说明结果。
- 运行聊天时会读取 Agent Mode 指令、项目灵魂、记忆、USER/IDENTITY 和 TODO 上下文。
- 项目首页 Agent 设置模态提供项目、Context、常规、卡片顺序和 Skills 面板。
- Skills 面板按 `skill.path` 保存模型覆盖。
- MCP 面板展示全局已启用 server，支持当前项目独立启用/停用、刷新运行状态、查看连接测试缓存工具并配置 tool policy。

## 用户流程

```text
1. 进入项目的 Agent 模式，逐项查看目录和文件差异
   ↓
2. 取消保持原样，确认开启后写入预览中的变更
   ↓
3. 后续对话使用这个项目的上下文
   ↓
4. 关闭时选择保留文件或先预览可撤销的变更
```

## 还没做什么

- MCP 项目开关、tool policy、字段级未解析提示、按 server 分组、工具风险标注、policy 来源和失败恢复文案已完成实现与正式验收；真实外部 MCP server 进程/网络连通可作为后续 live smoke。

## 关键决策

- [文件预览与撤销](design.md)使用本机设置中保存的写入凭据。仅设置项目默认模型不需要启用模式或改动项目文件。
- TODO 模式可以独立启停，关闭时只移除 AgentOS 管理内容。
- MCP server 定义和总开关在全局 MCP 设置页保存；项目只保存是否启用这些全局 server 以及 tool policy，不混入全局模型 Provider。

## 验收

- 验收契约与实现状态见 `acceptance.md`。

## 关联模块

- `chat-agent-runtime`：运行时读取并注入 Agent Mode 上下文，消费项目 MCP 配置并把 server 状态、tool 调用和权限结果反馈到 Chat。
- `file-context`：提供项目文档和 Context 面板文件能力。
- `model-settings`：提供项目默认模型和 Skill 覆盖候选。
