# omni-ui 多模态融合与语音控制技术说明

## 依赖和职责

当前依赖为 `@xue160709/omni-ui-core` 与 `@xue160709/omni-ui-react` 0.4.0。主窗口从 `@xue160709/omni-ui-react/ai-bridge` 引入 `useAiBridge`。SDK 提供本地解析、界面对象、提议和确认。AgentOS 选择模型并发起请求，业务执行器完成操作。自动化回放也使用公开入口。

## 从录音到回执

1. `electron/main.ts` 创建独立的 `voice.html` 窗口，用 `show()` 和 `focus()` 唤起，渲染页聚焦输入框。快捷键由 `electron/voice-shortcut.ts` 管理。先注册新按键再保存偏好，保存失败时撤销新注册，旧按键仍可用。
2. `electron/speech-recognition.ts` 在第一次异步调用前占用录音会话。主进程给命令窗分配一次性录音编号，等待主窗口登记并在 3 秒内应答后才启动识别。启动、停止、取消和助手事件按窗口及代次校验，只放行首条非空终稿。`electron/speech-window.ts` 在主动隐藏时同步撤销录音，另处理最小化、关闭、主文档重载和 macOS 应用隐藏。可见窗口的迟到隐藏事件不能取消新一轮录音。`native/speech-cli/SpeechCLI.swift` 丢弃已取消的授权回调，转写失败不把中间稿变成最终稿。
3. `src/voice-main.tsx` 与 `src/voice-state.ts` 管理录音状态、错误、可编辑终稿、请求编号和待决定状态。IPC 调用前就登记请求编号和决定步骤，防止早到的回执被后到的接收确认覆盖。快捷键信息不能结束待处理请求。
4. `electron/voice-command-gate.ts` 与主进程限制提交、选择和结果的来源，一次只转发一个待处理请求。执行等待 40 秒，候选或确认等待 30 秒，超时释放并通知主窗口取消待处理轮次。超时不代表外部动作已撤销。
5. 主窗口的 `src/multimodal/AgentOsMultimodal.tsx` 注册业务执行器。`voice-session.ts` 关联原始解析、快照、请求、候选和确认，避免再读其他请求留下的最后一次解析。同一 Provider 在开始时保存 voiceRevision、focusRevision、contextEpoch、项目、对话、页面和标签。输入控件用弱引用比对实际焦点，覆盖后台无焦点事件的切换，不采集输入值。路由到聊天、解析、候选与确认时都要核对适用范围。若无任何事件且焦点在两次核对间已回到原控件，无法还原中间轨迹。
6. `src/components/chat/ChatPage.tsx` 返回实际投递结果。独立请求不附带当前草稿或附件。搜索参数经 AppShell 到 AppSearchModal，任务卡由 `task-card-bridge.ts` 等待匹配项目的 ProjectHomeSurface 回应，接收端不存在或刷新失败会拒绝操作。

## 命令窗口与快捷操作

- `AgentOsMultimodal.tsx` 按项目 ID、主目录和对话 ID 生成本轮标识。改名仅更新展示文字。主进程的 `electron/voice-window.ts` 校验窗口、顶层文档与 URL，向命令窗口提供项目名、对话名及标识。项目路径留在主进程。主窗口卸载或重新导航后撤销目标。
- 手动输入保留起始标识，目标改变需要用户主动重新绑定。提交时 `VoiceCommandSession` 独立核对标识，录音另有原始范围校验。模型建议、选择与确认仍经过既有执行流程。
- Gemini Live 提出命令或助手任务时，`captureLive` 先登记 `voice.intent.hypothesized`，再读取当下的可见对象。这样可以纳入仅由 CSS 悬停显示的控件。批准时仍然对照原始界面版本、焦点、项目、对话和后端，不在批准后重新选定目标。
- `src/voice-actions.ts` 集中定义可编辑模板，复用 `classifyVoiceAutoRoute` 和拦截规则预览去向。预览不发起模型请求。`src/voice-quick-actions.tsx` 在展开时按当前标识查询技能，主进程的 `listProjectSkillNames` 复用项目技能发现，只返回名称，忽略过期结果。选择条目只写入输入框，后续提交走 `VoiceCommandGate` 和 `VoiceCommandSession`。
- `src/voice-window-hooks.ts` 使用 ResizeObserver 测量内部内容。普通窗口宽 480，高度限制在 140 至 520 之间，超长内容滚动。主进程根据屏幕工作区调整位置。实时通话使用 480 × 372，收起后为 368 × 72。

## 解析和授权

- `voice-routing.ts` 处理口语、否定、改口、复合命令、正文和路由。`voice-selection.ts` 先保留自由文本、检索范围与明确网址，按规则提取可见实体。同名列候选，位置按可见顺序匹配。“当前对话”和具名实体使用不同动作。完整标题和口语限定词同时能匹配不同对象时暂停处理。其余命令先交给 SDK 本地规则。
- `actions.ts` 区分页面和实体动作，按目标补入业务 ID。只有明确声明 `voiceCallable`、`modelCallable`、风险、参数校验和允许字段的动作才向模型提供。任务卡允许无关状态更新，仍复核项目、卡片、位置和可用状态。
- `ai-bridge.ts` 从本轮 `turn.context` 提取原话、临时目标编号、可用动作、显示名称、必要焦点和状态，省去路径别名、草稿、附件及完整快照。主窗口需要模型判断时，主进程检查 Claude Code 是否在本机可用并已启用，同时核对个人模型。满足条件后用本机 CLI 查询一轮，关闭工具、MCP、技能、外部设置来源和会话保存。缺少工具或配置时提示修复，遇到不支持的启动参数时返回固定的更新提示。语音入口不转交命令行错误正文。确定性的本地命令继续走原有规则。窗口取消或超时会中止查询。聊天任务沿用原有权限。
- 模型必须返回属于同一目标的动作和参数，置信度是 0.7 到 1 之间的有限数值。拒绝原始控件操作、伪造身份和确认、无效对象及多余字段。发送正文必须来自用户原话，模型无法借用草稿。单一提议交给 `turn.propose`，多个候选由用户选定后再提议，无需再次查询模型。
- `voice-session.ts` 等待本地解析写入主窗口后再开始模型轮次。确认时复核命令编号、作用范围、有效期与最新预览，再按原轮次调用 `bridge.confirm`。仅 `committed` 和 `noop` 表示成功。状态未核实时提示先检查实际结果。
- `voice-targets.ts` 优先精确匹配模型、技能和 MCP 服务，简称必须唯一。`voice-preview.ts` 为归档、模型、技能和服务生成确认文案与对象标识。确认前重新读取目标，目标变更时停止。切换模型使用当前对话的模型选择路径。
- 桥接只接受 confirmationKeys 列出的模型、技能、服务名及开关。命令规范化后仍须与可展示字段一致，对话编号由当前对象绑定。重名对话没有可辨认位置时不能批准。
- 主进程从项目、服务连接配置、加载选项、开关和相关工具策略计算服务版本。命令窗不接收服务的环境变量和请求头。确认后，设置仓库在同一次同步读取和写入之间再次核对版本，合并单个服务开关，保留其他服务的最新改动。
- 实际命令仍逐条执行。字段版本、协作撤销、批量中断及恢复通过独立 SDK 样例检查，不赋予模型额外权限。
- `system.openApp` 通过主进程参数化的 `/usr/bin/open -a` 运行，不拼接 shell。明确网址和 Google 等已知网页在本地处理，拒绝非 HTTP(S) 协议、用户名密码或无效主机，保留路径、查询和片段。只由业务执行器调用外部桥。
- 模型设置快照只暴露 `hasStoredCredential`，已存凭据在主进程按厂商 ID、地址、鉴权方式匹配。意图日志记录来源、型号、原话长度及摘要、耗时和结果类别，不输出原话、凭据片段或服务端原始错误。

## 工作区动作

- workspace-commands.ts 按单个操作提取项目名、文件名、会话、序号或文字片段。voice-session.ts 保留语音起点、显式聊天、否定、改口和复合操作检查。已识别的局部动作找不到目标时直接返回，不交给模型猜测。
- WorkspaceVoiceProvider.tsx 只注册当前已挂载组件提供的动作。工作区动作仅供本机调用，禁用模型调用。原有公开目录的页面跳转仍走目录路径。
- workspace-voice.ts 的 useWorkspaceVoice 以业务对象、可见范围及当前弹窗登记操作。workspace-bindings.ts 记录录音起点可见的对象版本。命令只携带一次性引用，参数和草稿内容由当前渲染进程保管。
- 从预览到执行都要匹配相同的请求、页面、动作、对象版本和参数。取消、过期和卸载会停止待执行操作。调用原处理函数后依业务状态、可见控件或接口结果核对，无法核实时不自动重交。
- 指定刷新单张卡片时，首页把已发现的卡片标识传给 home-plugin-runner.ts，仅运行对应提取器，并保留其他缓存。全量刷新不带限定。

## 界面集成

- `src/main.tsx` 挂载 MultimodalProvider。保持 `#app > [data-mm-root]` 全高和 `min-height: 0`，避免主窗口裁剪。MultimodalPage 以 `display: contents` 参与语义注册。
- 侧栏项目、对话和首页任务卡以实体注册。主窗口只提供执行环境，命令输入留在独立窗口。开发环境按 Ctrl / Command + Shift + O 打开检查器，生产环境不提供该入口。
- Desktop Seam 使用 `src/desktop-seam.ts`、`electron/preload.ts`、`src/desktop-api.ts` 与 `src/desktop-types.ts` 定义 IPC 契约。

## 本地检查

在完成前端、主进程和预加载构建后，运行 `npm run verify:voice-workspace -- both` 复测原话、对照、确认和保护场景。`npm run verify:voice-workspace -- variants` 测试补充说法，`npm run verify:voice-workspace -- dictation` 复查省略中文标点的转写。使用临时用户目录和模拟数据，真实听写和外部服务另行验证。


- 紧凑窗口回归可运行 `node scripts/build-voice-dev-fixture.mjs` 和 `node_modules/.bin/electron scripts/verify-voice-window.cjs --dev-fixture --palette`。覆盖键盘焦点、输入法、目标切换、技能选择、窗口高度和中英文界面。

- `npm run typecheck` 与 `npm run test:electron` 检查类型、录音所有权、窗口状态、凭据和已有功能。原生助手在 macOS 上通过 `npm run build:speech-cli` 单独编译。
- `npm run audit:voice-command-bdd` 检查原始路由。`npm run audit:voice-phrases -- --write-report` 在 `test-results/voice-reliability/` 生成逐句预期与实际结果。使用固定快照和模拟动作终点，不能证明外部程序已经执行。
- `node_modules/.bin/vite build` 生成主进程、预加载及渲染包，再运行 `node_modules/.bin/electron scripts/verify-voice-window.cjs`。开发入口另运行 `node scripts/build-voice-dev-fixture.mjs`，并为前述 Electron 命令添加 `--dev-fixture`。测试隔离用户目录，使用真实窗口和预加载，主进程 IPC 使用测试适配器，语音、模型及外部系统使用替身。单独运行 `node_modules/.bin/electron scripts/verify-voice-window.cjs --project-chat` 核对 Project Chat 写入和侧栏同步。设置 `VOICE_TEST_OUTPUT` 可为每组保存单独的截图与回执。
- 生产包构建后用 `npm run verify:voice-origin` 检查录音来源与页面变化，用 `npm run verify:voice-sequence` 检查候选、迟到回执和服务变化，用 `npm run verify:voice-project-chat` 核对项目写入。用 `npm run verify:omni-sdk` 构建并运行独立样例。脚本不会对外发布。
