# omni-ui 多模态融合与语音控制技术说明

## 从录音到回执

1. `electron/main.ts` 创建独立的 `voice.html` 窗口，用 `showInactive` 唤起。快捷键由 `electron/voice-shortcut.ts` 管理。先注册新按键再保存偏好，保存失败时撤销新注册，旧按键仍可用。
2. `electron/speech-recognition.ts` 在第一次异步调用前占用录音会话。启动、停止、取消和助手事件按窗口及代次校验。`electron/speech-window.ts` 处理窗口退出。`native/speech-cli/SpeechCLI.swift` 丢弃已取消的授权回调，转写失败不把中间稿变成最终稿。
3. `src/voice-main.tsx` 与 `src/voice-state.ts` 管理录音状态、错误、可编辑终稿、请求编号和待决定状态。IPC 调用前就登记请求，防止早到的回执被后到的接收确认覆盖。快捷键信息不能结束待处理请求。
4. `electron/voice-command-gate.ts` 与主进程限制提交、选择和结果的来源，一次只转发一个待处理请求。执行等待 40 秒，候选或确认等待 30 秒，超时释放并通知主窗口取消待处理轮次。超时不代表外部动作已撤销。
5. 主窗口的 `src/multimodal/AgentOsMultimodal.tsx` 注册业务执行器。`voice-session.ts` 关联原始解析、快照、请求、候选和确认，避免再读其他请求留下的最后一次解析。选择和确认时复核页面、项目、对话和目标状态。
6. `src/components/chat/ChatPage.tsx` 返回实际投递结果。独立请求不附带当前草稿或附件。搜索参数经 AppShell 到 AppSearchModal，任务卡由 `task-card-bridge.ts` 等待匹配项目的 ProjectHomeSurface 回应，接收端不存在或刷新失败会拒绝操作。

## 解析和授权

- `voice-routing.ts` 处理口语、否定、改口、复合命令、正文和路由。`voice-selection.ts` 先保留自由文本、检索范围与明确网址，按规则提取可见实体。同名列候选，位置按可见顺序匹配。其它命令交给 omni-ui 规则和模型解析。
- `config.ts` 只传入原话和白名单语义数据，包含可执行节点的名称和标识。敏感控件、输入框内容、路径别名和原始状态不作为快照发送。主进程 Claude Agent SDK 意图请求最多一轮，关闭工具、MCP、技能和外部设置来源。聊天任务沿用现有聊天权限。
- `intent-normalizer.ts` 只把纯页面动作重新绑定到当前页面。保留模型给出的实体、动作和参数。模型建议在融合前校验原始置信度、允许的动作、目标和参数，拒绝低于 0.7 的建议、原始控件操作、无效对象和非法布尔值。业务执行前再由 omni-ui 做校验。
- `voice-targets.ts` 优先精确匹配模型、技能和 MCP 服务，简称必须唯一。`voice-preview.ts` 为归档、模型、技能和服务生成确认文案与对象标识。确认前重新读取目标，目标变更时停止。切换模型使用当前对话的模型选择路径。
- `system.openApp` 通过主进程参数化的 `/usr/bin/open -a` 运行，不拼接 shell。明确网址和 Google 等已知网页在本地处理，拒绝非 HTTP(S) 协议、用户名密码或无效主机，保留路径、查询和片段。只由业务执行器调用外部桥。
- 模型设置快照只暴露 `hasStoredCredential`，已存凭据在主进程按厂商 ID、地址、鉴权方式匹配。意图日志记录来源、型号、原话长度及摘要、耗时和结果类别，不输出原话、凭据片段或服务端原始错误。

## 界面集成

- `src/main.tsx` 挂载 MultimodalProvider。保持 `#app > [data-mm-root]` 全高和 `min-height: 0`，避免主窗口裁剪。MultimodalPage 以 `display: contents` 参与语义注册。
- 侧栏项目、对话和首页任务卡以实体注册。主窗口只提供执行环境，命令输入留在独立窗口。开发环境按 Ctrl / Command + Shift + O 打开检查器，生产环境不提供该入口。
- Desktop Seam 使用 `src/desktop-seam.ts`、`electron/preload.ts`、`src/desktop-api.ts` 与 `src/desktop-types.ts` 定义 IPC 契约。

## 本地检查

- `npm run typecheck` 与 `npm run test:electron` 检查类型、录音所有权、窗口状态、凭据和已有功能。原生助手在 macOS 上通过 `npm run build:speech-cli` 单独编译。
- `npm run audit:voice-command-bdd` 检查原始路由。`npm run audit:voice-phrases -- --write-report` 在 `test-results/voice-reliability/` 生成逐句预期与实际结果。使用固定快照和模拟动作终点，不能证明外部程序已经执行。
- `node_modules/.bin/vite build` 生成主进程、预加载及渲染包，再运行 `node_modules/.bin/electron scripts/verify-voice-window.cjs`。开发入口另运行 `node scripts/build-voice-dev-fixture.mjs`，并为前述 Electron 命令添加 `--dev-fixture`。测试隔离用户目录，使用真实窗口和预加载，主进程 IPC 使用测试适配器，语音、模型及外部系统使用替身。
