# Gemini Live 开发自检

2026-12-24，AgentOS 0.1.17，macOS arm64，Electron 30.5.1，Node 26.8.1。[第 1 版场景](ExampleMapping.md)中 01–06 已完成受控自检，07 待真实服务和硬件验证。未做独立正式验收，保留在 active。

## 使用入口

在「全局设置 → 常规 → 实时语音 · Gemini Live」保存个人 API Key。按命令窗口快捷键（默认 `⌥ Space`），选择「实时通话 → 开始通话」。没有密钥时，可直接前往设置。尚未创建项目也能配置。

收起后麦克风仍工作，可静音或挂断。隐藏、关闭、重载语音窗口，或替换、移除密钥会结束本次通话。断线后需要重新连接和授权。已提交的 Agent 任务继续由主窗口管理。

## 结果

| 检查 | 结果与范围 |
| --- | --- |
| AC-LIVE-01/02 | 测试密钥可保存、更换、删除。拒绝无安全存储的写入，保留原密钥。重新打开只返回配置状态。未主动开始时不请求麦克风、不拨号。核对中文浅色、英文深色和无项目首次配置。 |
| AC-LIVE-03/04 | 窗口实际加载 AudioWorklet，在静音媒体流上检查输入帧、播放调度、插话清队列、字幕、文字、静音、收起、挂断、迟到授权和断线重试。另用本机 WebSocket 交换文本与二进制帧并正常关闭。验证超时、鉴权错误、限流和旧会话隔离。 |
| AC-LIVE-05/06 | 默认无项目工具。授权后可查询状态。核对片段分享、拒绝、取消和过期。界面操作走原命令通路，目标变化后拒绝执行。任务只投递一次，完成时只通知状态，确认后才分享预览中的正文。 |
| AC-LIVE-07 | **未实拨**。测试替代了系统加密服务、Google 端、麦克风输入和 Agent 回执。没有读取个人凭据、使用付费账号或启动真实 CLI。真实系统钥匙串、中文连续对话、扬声器回声、打断延迟和真实任务回执待验证。 |

## 可复核证据

本次提交以远端 main 的 `ed332d122c13a8bfb9bc539266a7b57ccb835f12` 为基线，只提取 Gemini Live 改动。隔离副本按锁文件安装依赖，使用同版 Electron 运行受控窗口。运行服务测试用的锁文件由仓库忽略，先通过 `npm install --prefix test-fixtures/local-app-runtime --package-lock-only --ignore-scripts --offline` 在本地生成。

- `npm run typecheck` 与 `node_modules/.bin/vite build` 通过，覆盖两个页面、主进程和预加载。当前工作区也通过类型检查。
- `node --test --test-concurrency=4 --test-timeout=60000 electron/*.test.mjs` 在上述隔离版本复跑通过 677/677，其中 Gemini Live 13 项，无跳过。首次并行运行时，本地应用进程恢复用例在等待 10 毫秒后未检测到新进程。该用例单独复测和全量复跑均通过，未修改其代码或断言。
- `npm run verify:gemini-live` 通过 8/8 组，`npm run verify:gemini-live -- --legacy-live` 在兼容路径通过同样 8 组。使用隔离 Electron 窗口及生产构建的渲染、预加载代码。受控主进程加载实际 Live 控制器和 IPC 处理器。
- `verify:voice-windows` 23 组、`verify:voice-project-chat` 1 组、`verify:voice-origin` 10 组、`verify:voice-sequence` 8 组通过。补齐测试工作区数据，主窗口重载后等模型列表恢复再录音。原有断言保留。`npm run audit:voice-phrases` 的 540 句路由结果均符合预期。
- 在前期并行开发工作区单独做过 712 项测试和 macOS arm64 目录包检查。核对 16,209 个 ASAR 条目中的页面、音频模块、`ws` 依赖、主进程端点及包外听写助手，检查麦克风权限说明。未签名、公证、安装或发布。

实现对照 [Google Live WebSocket 接口](https://aistudio.google.com/docs/live-api/get-started-websocket)和[工具调用说明](https://aistudio.google.com/docs/live-api/tools)。服务端握手、真实计费和硬件表现以实拨为准。
