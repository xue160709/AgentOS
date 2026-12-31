# 桌面外壳、设置与发布

## 模块定位

桌面外壳、设置与发布模块负责 Electron 宿主能力、全局设置、托盘/窗口行为、macOS 语音 helper、自动更新和打包发布配置。

## 当前已实现

- 主窗口配置默认尺寸、最小尺寸、标题栏、平台窗口 chrome、外链处理和 single instance 行为。
- preload 暴露 `window.desktop` 与 `window.claudeChat`，不暴露通用 `ipcRenderer`。
- 全局设置按「常用」「连接与项目」「系统」分组。可查找语言、护眼、快捷键、模型、用量等，按回车定位到第一个结果。查找只匹配内置名称和常用说法。
- 「模型与工具」说明已有账号和聊天工具的关系。普通聊天选择一种可用工具即可，Git、自备模型和实时语音均可跳过。
- 「常规」集中管理语言、桌面行为和侧边栏显示。桌面开关自动保存，写入失败保留原值并提示重试。界面语言重启后生效，实时语音密钥有独立的保存操作。
- 「联网搜索」决定 Claude Code 如何搜索网页。默认使用工具内置搜索。自选服务可用 DuckDuckGo，或为 Brave、Tavily 分别配置密钥、备用顺序与连接测试。
- 微信聊天、网站连接说明操作起点和信息去向。工具连接和项目助手说明当前项目与使用范围。没有项目时可以从原页添加，已有可选项目时也能直接选用。
- 「版本更新」按运行版本展示可用操作。开发者入口仅在启用时出现，清理工作区或模型配置前会列明影响和保留项。
- 带有发布源配置的安装包支持检查、下载和安装 GitHub Releases 更新。
- macOS Apple Speech helper 通过独立 `.app` 和 Unix socket 传输 status/partial/final/error。
- 构建配置覆盖 macOS、Windows、Linux，并包含 macOS hardened runtime、entitlements 和 Speech helper 资源。

## 调整一项设置

1. 从主窗口打开「全局设置」，选择分类或输入任务名称。窄窗点顶栏的当前分类可展开导航。
2. 例如输入「护眼」再按回车，焦点移到护眼开关。按空格或点击才会改变设置。若查无结果，可按 Esc 或清空输入。
3. 根据当前项的保存提示确认结果。联网搜索的选择会自动保存，服务是否可用还取决于密钥和连接测试。
4. 点「返回应用」继续原来的操作。可重新进入设置查看实际保存的状态。

[查看各项操作的反馈与恢复方式](design.md)

## 还没做什么

- 桌面外壳 acceptance 已完成正式验收状态同步；当前 21 个场景中 18 个通过、3 个保留为真实 Electron GUI / macOS 系统权限人工确认项。
- 剩余人工项：close-to-tray 真实托盘行为、macOS 语音授权成功路径、macOS 语音权限拒绝恢复路径。
- 发布/打包和自动更新已有 build/local build/source audit 证据；真实 release 渠道、签名、公证和更新服务器仍需在发布流程中单独 live smoke。
- MCP 设置复制、删除确认、无项目空态、字段级连接测试、搜索 Provider 设置与 Key 池已完成实现与正式验收。

## 关键决策

- 开发环境和没有发布源的本地构建不启用宿主自动更新。项目应用仍可[从本地源码更新和回退](../project-app/README.md)。
- 语音识别拆成原生 helper，避免把系统权限和长生命周期塞进渲染层。
- MCP 不放入全局模型设置主表单；全局设置提供独立 MCP Tab 管理 server 定义和总开关，项目 Agent 设置只保存本项目开关覆盖和 tool policy。
- 「联网搜索」和「查找设置」是两个入口。只有显式切换到自选服务，AgentOS 才会接管 Claude Code 的 `WebSearch`。

## 验收

- 验收契约与实现状态见 `acceptance.md`。

## 关联模块

- `agentos`：提供桌面工作台全局宿主。
- `model-settings`：设置页承载 Provider 配置，并与 MCP 工具配置保持边界。
- `chat-agent-runtime`：使用语音输入和受控聊天 IPC。
- `agent-mode`：项目 Agent 设置承载 MCP 开关覆盖、运行状态和 tool policy。
- `chat-agent-runtime`：读取全局搜索设置并决定 WebSearch runtime 路由。
