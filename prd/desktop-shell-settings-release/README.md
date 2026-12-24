# 桌面外壳、设置与发布

## 模块定位

桌面外壳、设置与发布模块负责 Electron 宿主能力、全局设置、托盘/窗口行为、macOS 语音 helper、自动更新和打包发布配置。

## 当前已实现

- 主窗口配置默认尺寸、最小尺寸、标题栏、平台窗口 chrome、外链处理和 single instance 行为。
- preload 暴露 `window.desktop` 与 `window.claudeChat`，不暴露通用 `ipcRenderer`。
- 设置页包含模型、搜索、MCP、Project Skills、Agent Mode USER/IDENTITY、更新和开发者入口。
- 全局“搜索”设置页可选择原生 Web Search 或 AgentOS 搜索 Provider，并配置 DuckDuckGo Search、Brave Search、Tavily、Brave/Tavily Provider API Key 池和 Provider 连接测试。
- 桌面偏好保存 close-to-tray、open-at-login、eye comfort 和 locale，并影响托盘、登录项、渲染 class 与语言。
- 带有发布源配置的安装包支持检查、下载和安装 GitHub Releases 更新。
- macOS Apple Speech helper 通过独立 `.app` 和 Unix socket 传输 status/partial/final/error。
- 构建配置覆盖 macOS、Windows、Linux，并包含 macOS hardened runtime、entitlements 和 Speech helper 资源。

## 用户流程

```text
1. 用户启动 AgentOS 桌面应用
   ↓
2. Electron 主进程创建窗口、托盘和受控 IPC
   ↓
3. 用户在设置页修改偏好、语言、模型和更新选项
   ↓
4. 带发布源的版本可检查更新并安装新版本。
```

## 还没做什么

- 桌面外壳 acceptance 已完成正式验收状态同步；当前 21 个场景中 18 个通过、3 个保留为真实 Electron GUI / macOS 系统权限人工确认项。
- 剩余人工项：close-to-tray 真实托盘行为、macOS 语音授权成功路径、macOS 语音权限拒绝恢复路径。
- 发布/打包和自动更新已有 build/local build/source audit 证据；真实 release 渠道、签名、公证和更新服务器仍需在发布流程中单独 live smoke。
- MCP 设置复制、删除确认、无项目空态、字段级连接测试、搜索 Provider 设置与 Key 池已完成实现与正式验收。

## 关键决策

- 开发环境和没有发布源的本地构建不启用宿主自动更新。项目应用仍可[从本地源码更新和回退](../project-app/README.md)。
- 语音识别拆成原生 helper，避免把系统权限和长生命周期塞进渲染层。
- MCP 不放入全局模型设置主表单；全局设置提供独立 MCP Tab 管理 server 定义和总开关，项目 Agent 设置只保存本项目开关覆盖和 tool policy。
- 搜索也从模型设置中独立出来作为全局设置页；原生 Web Search 保持默认路径，AgentOS Provider 只在用户显式切换后接管运行时 `WebSearch`。

## 验收

- 验收契约与实现状态见 `acceptance.md`。

## 关联模块

- `agentos`：提供桌面工作台全局宿主。
- `model-settings`：设置页承载 Provider 配置，并与 MCP 工具配置保持边界。
- `chat-agent-runtime`：使用语音输入和受控聊天 IPC。
- `agent-mode`：项目 Agent 设置承载 MCP 开关覆盖、运行状态和 tool policy。
- `chat-agent-runtime`：读取全局搜索设置并决定 WebSearch runtime 路由。
