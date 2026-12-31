# 桌面外壳、设置与发布技术文档

## 代码入口

| 路径 | 作用 |
| --- | --- |
| `electron/main.ts` | BrowserWindow、托盘、single instance、IPC、偏好、文件/聊天桥接。 |
| `electron/preload.ts` | `desktop` 与 `claudeChat` 受控桥接。 |
| `electron/window-chrome.ts` | 平台窗口 chrome。 |
| `electron/app-menu.ts`、`electron/about-panel.ts` | 应用菜单与 About 面板。 |
| `electron/desktop-preferences-store.ts` | 桌面偏好读写。 |
| `electron/app-updater.ts` | GitHub Releases 自动更新。 |
| `electron/speech-recognition.ts` | macOS Apple Speech helper 管理。 |
| `native/speech-cli/SpeechCLI.swift` | Swift 语音 helper。 |
| `electron-builder.config.cjs`、`electron-builder.json5` | 打包、发布和平台资源配置。 |
| [构建脚本](../../package.json)、[发布环境示例](../../scripts/release-env.example.sh) | 分别定义本地构建与发布入口，以及发布所需的环境选项。 |
| `electron/desktop-seam.test.mjs`、`electron/window-chrome.test.mjs` | 桌面 seam 与窗口 chrome 测试。 |
| [设置导航](../../src/components/SettingsNavigation.tsx) | 分类和内置关键词查找。结果选中后等待页面挂载，定位到控件、分区或可见标题。 |
| [模型和搜索](../../src/components/setting/ClaudeAgentSettingsPage.tsx) | 个人模型、搜索方式和服务，凭据遮挡、自动保存、连接测试。 |
| [常规](../../src/components/setting/ProjectSkillsSettingsPage.tsx) | 读取桌面偏好，保存时等待主进程确认。读取失败时允许重试，语音凭据由 GeminiLiveSettings 单独保存。 |
| [工具连接](../../src/components/setting/McpSettingsPage.tsx)、[项目助手](../../src/components/setting/AgentModeSettingsPage.tsx) | 显示项目身份。空页由 AppShell 展示，传入当前设置分类以保留选取项目后的目标。 |
| `src/components/setting/SettingsPage.tsx`、`src/components/app-shell-constants.ts` | 设置分类路由、侧栏入口和 `#settings/search` 解析。 |
| `src/desktop-types.ts`、`src/desktop-api.ts`、`src/desktop-seam.ts` | 全局搜索设置与 Provider Test 类型、受控 desktop adapter 和 IPC channel 契约。 |
| `electron/agent-mode-settings-store.ts`、`electron/agent-mode-settings-store.test.mjs` | 全局 MCP 与全局 WebSearch 设置持久化、归一化和 store 单测。 |
| `src/components/chat/ProjectHomeSurface.tsx`、`src/components/AppAgentStatusPopover.tsx` | 项目 MCP 开关覆盖与状态面板跳转的主要 UI seam。 |

## 数据结构

- `DesktopPreferences`：closeToTray、openAtLogin、eyeComfortMode、locale。
- `AppUpdaterState`：更新阶段、版本、release notes、进度和错误。
- `SpeechRecognitionSnapshot` / `SpeechRecognitionEvent`：语音状态、partial/final/error。
- `DESKTOP_SEAM_CAPABILITIES`：所有命名桌面能力。
- MCP 设置入口：全局设置页管理 MCP server 定义、全局开关和连接测试缓存；项目 Agent 设置模态只保存当前项目开关覆盖和 tool policy；Chat 状态面板可跳转到当前项目 MCP 面板。
- `AgentWebSearchSettings`：`mode` 为 `native` 或 `agentos`，`provider` 为 `duckduckgo` / `brave` / `tavily`，并保存 Brave/Tavily API Key 池或环境变量引用；旧值 `duckduckgo-instant` 会归一化为 `duckduckgo`，旧版单 Key 字段会迁移为单元素池。
- `AgentWebSearchProviderTestResult`：搜索 Provider 连接测试的成功/失败、凭据状态、错误分类和恢复建议。

## 调用链路

```text
Electron app ready
  -> install menu/about/preferences/updater
  -> createWindow + preload
  -> register desktop/claude IPC
  -> renderer 通过 window.desktop / window.claudeChat 调用

packaged update
  -> app.isPackaged && resources/app-update.yml exists
  -> appUpdaterService.scheduleUpdateChecks
  -> electron-updater
  -> app-updater:event 推送 UI

search settings
  -> #settings/search
  -> GlobalWebSearchSettingsPage
  -> window.desktop.getGlobalWebSearchSettings / saveGlobalWebSearchSettings / testGlobalWebSearchProvider
  -> desktop:get-global-web-search-settings / desktop:save-global-web-search-settings / desktop:test-global-web-search-provider
  -> AgentModeSettingsStore.globalWebSearchSettings
  -> ClaudeAgentRunner.resolveWebSearchSettings
```

## 日志与调试

- 自动更新错误写入 `AppUpdaterState.errorMessage`，UI 通过状态展示。
- Speech helper stderr 进入 warn；helper 事件通过 Unix socket NDJSON 转 IPC。
- 剪贴板 SVG/PNG 有大小与尺寸限制，避免异常大数据写入系统剪贴板。
- 搜索设置页和主进程只记录是否保存、Provider id、Key 池条目数量和脱敏 keyIndex 等摘要；Brave/Tavily API Key 不应进入日志、状态面板或错误摘要明文。

## 测试与验收

- 自动测试：`electron/desktop-seam.test.mjs`、`electron/window-chrome.test.mjs`、`electron/agent-mode-settings-store.test.mjs`。
- `node scripts/verify-settings-autosave.mjs --experience` 在隔离 Electron 窗口通过受控接口检查读取、写入失败、回滚、搜索验证与不同更新阶段。
- 搜索设置选择器：`[data-testid="global-web-search-settings-page"]`、`[data-testid="web-search-mode-options"]`、`[data-testid="web-search-provider-options"]`、`[data-testid="web-search-provider-test"]`、`[data-testid="web-search-provider-test-status"]`、`[data-testid="web-search-key-status"]`。
- 构建验证按需运行：`npm run build:local` 或 `npm run build`，不作为日常默认自检。
- 正式验收当前剩余 3 个人工 GUI / 系统权限项：close-to-tray、macOS 语音授权成功、macOS 语音权限拒绝。详见 `acceptance.md` 和 `TESTING_CHECKLIST.md`。
- 验收契约：`prd/desktop-shell-settings-release/acceptance.md`。

## 边界情况

- 开发环境和缺少 `app-update.yml` 的本地构建返回 `updatesSupported: false`，手动检查也不发起请求。带发布源的包仍通过 electron-updater 更新。回归覆盖见[更新检查](../../electron/app-updater.test.mjs)。
- close-to-tray 开启时窗口关闭会隐藏而不是退出。
- 第二个实例启动会聚焦已有窗口。
- 非 macOS 语音状态为 unsupported。
- Apple 凭据缺 Team ID 时 notarization 被禁用并输出警告。
- 工具连接和项目助手共享项目选择。无项目时说明各自的用途，选中已有项目或新增目录后保留当前分类。缺失目录不能直接选用。
- MCP 连接测试可能启动子进程或访问网络，设置页应有加载、取消/超时、禁用和错误状态。
- 联网搜索默认折叠自选服务。切换服务、修改密钥或顺序会清除旧测试结果。需要密钥的服务在缺少凭据时保留选项，在字段前显示补充方法并禁用测试。
- DuckDuckGo 不需要 Key，普通 query 会直接读取 HTML 搜索结果；若遇到 bot challenge 或网络不可达，运行时返回空结果而不是工具错误。Brave/Tavily 需要至少一个 Key 或 `${ENV_NAME}` 引用，设置页 Provider Test 会展示 `configured / env-resolved / env-missing` 凭据状态、Key 池测试结果和 auth/quota/bot-challenge/network/service 恢复提示。

## TODO 对应项

- `TODO.md §14`：补 close-to-tray 与 macOS 语音权限人工确认、真实 release 渠道 live smoke 和全页面点击式 E2E。
- `TODO.md §15`：MCP 复制、删除确认、字段级修复提示、无项目空态、设置导航和搜索 Provider 连接测试/恢复文案均已补齐并完成正式验收。

## 2026-06-24 桌面端验收记录

- commit：`27851a1fcbd8e8a85b0892d8a5d30db5a17acc5f`
- 日期：`2026-06-24`
- 变化摘要：同步全量 `project-verify`、WebSearch API Key 池增量验收与交互流程复查结果；搜索、MCP、设置导航、自动更新开发态和 packaged install 入口已完成正式验收状态同步。
- 已确认：搜索、MCP、设置页、受控 preload、开发态更新和 packaged build/source audit 均已验收。
- 待确认：close-to-tray 真实托盘行为、macOS 语音授权成功、macOS 语音权限拒绝仍需人工 GUI；真实 release 渠道签名/公证/更新服务器仍需发布流程 live smoke。
