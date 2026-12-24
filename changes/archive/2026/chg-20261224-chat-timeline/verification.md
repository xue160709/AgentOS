# 聊天执行过程与子代理 · 验收记录

2026-12-24 · 第 1 版 · Electron / React / Vite · 独立正式验收

## 验收范围

[合同](ExampleMapping.md)内的 6 项场景、[交互说明](design.md)的 4 项约束全部通过。没有失败、跳过、取代或阻塞。主工作区还包含共享模型等并行改动，验收副本包含当时的集成源码。主仓库没有为验收提交、安装或发布。

| 版本 | 实际动作 |
| --- | --- |
| `0639906e42ba3f4363515770bc89bf7bb405d137` | 主工作区基线 |
| `7e5168c0c408a9e2a7db50446d5aab2d27432d5a` | 隔离初验。5 项通过，子代理预览方向及范围未通过。四端完整实跑来自这一版。 |
| `fc6b819b81cad2500de54448c73dc22e0301d811` | 隔离复验。修正箭头样式误选正文，首轮坐标与截图反例均通过。 |
| `1d678f50fbf143d2d1d7e6f2da0d32f85b658620` | 最终隔离版。修正英文单步计数，加入中英文断言。协议、事件归一化、存储、实跑脚本与初验一致。 |

三版合同对象均为 `5eb949891179382f338a288da0f2b2db427980df`，设计对象均为 `0fc604f0cc0e432299e1a0e96dc985c2e36bed56`。验收者与实现者分开。复验使用相同实跑输入，不重复产生在线请求。最终测试前后副本无源码与暂存区差异。复核时 77 个集成源码和脚本文件与主工作区逐字节一致。[最终源码指纹](../../../../test-results/chat-timeline/final/source.sha256)用于和工作区比对。

## 真实运行

每个后端使用独立临时目录。主任务读 parent.txt 并比较两个数的不同质因数个数，子代理单独读 child.txt。主工具须读到 AQUA-47，子工具和子代理回复须分别含 MINT-83，主回复须含 AQUA-47 且不含子文件代码。实跑时打开未完成子任务的详情，持续观察到终态。主机使用应用的适配器、事件合并器、状态逻辑以及真实 Electron 会话组件。主界面用户气泡展示测试指令简写。

| 后端与来源 | 主思考事件 / 有文字 | 主工具 | 子工具与独立回复 | 窗口更新次数 |
| --- | --- | --- | --- | --- |
| Claude Agent SDK 0.3.142，已有 Claude Code 端点 glm-5.3 | 3 / 3 | 通过 | 通过 | 85 |
| Codex app-server 0.177.3，gpt-5.6-luna | 5 / 0 | 通过 | 通过 | 32 |
| DeepSeek Harness 0.2.2-rc.5，deepseek-flash | 3 / 3 | 通过 | 通过 | 28 |
| agy ACP 1.6.3，CLI 默认模型 | 3 / 3 | 通过 | 通过 | 26 |

- Claude SDK 的原生登录试跑未通过认证。正式实跑显式使用本机 Claude CLI 已配置的兼容端点，未修改账号或应用设置。未验证 Anthropic 原生账号。
- Codex 返回思考事件，应用据此计时，未提供正文或摘要文字。开发自检中 gpt-6.3-astra 也只有状态。摘要标志表示通道类型，不能当成收到摘要。带文字的摘要合并路径另有构造事件测试。
- agy 的调用成功只确认派发。子代理详情来自本次运行新建、核对工作区、父会话、角色和任务后的本机 CLI 记录。记录不可读、格式变化或匹配冲突时显示未收到回复，不猜测内容。
- 真实运行验证了每轮一个子任务。并行同号、乱序、拒绝、取消、超长和摘要降级使用可重复的构造事件。未在用户日常窗口发起请求，未操作用户项目或登录界面。

## 逐项核对

| 场景 | 结果与证据 |
| --- | --- |
| AC-CHAT-001 · DI-1 | 通过。分段展开、空内容标记、公开摘要、快照补全、跨轮同编号。主区合并相邻无正文的已完成思考，完整过程可逐段复核。 |
| AC-CHAT-002 · DI-1、DI-3 | 通过。同类成功工具归组，展开中更新保持焦点。输入结果分区，拒绝、失败直接可见。4 万字符样本以文本渲染并显示截断提示。 |
| AC-CHAT-003 · DI-2、DI-3 | 通过。首轮摘要被错误旋转，宽屏的 17×650 纠正为 650×17，窄屏为 239×17。两种语言下均在按钮内。切换代理、跳转线程、收起列表、关闭还焦及末帧跟随均通过。 |
| AC-CHAT-004 · DI-4 | 通过。拒绝、取消、审批、迟到消息和下一轮互不串扰。拒绝后不生成额外父工具。 |
| AC-CHAT-005 · DI-4 | 通过。热读保留活跃状态，冷启动对失联步骤标记中断。历史与独立窗口投影保留主子输出，兼容旧数据。 |
| AC-CHAT-006 · DI-1 至 DI-4 | 通过。四端实跑见上表。复验使用同批实跑记录重放启动、完成、历史和窗口投影，另用生产构建检查完整窗口。 |

## 复验入口

以下命令退出码均为 0。90 项定向用例和 2 项双语检查包含在全量回归内。首次在隔离环境运行全量测试时缺少被 Git 忽略的 local-app-runtime 测试目录锁文件，已从本机原样补齐。Vite 有大文件体积提示，构建成功。

- `node --test --test-concurrency=3 electron/*.test.mjs` 共 630 项通过。[全量输出](../../../../test-results/chat-timeline/final/suite.log)
- `npm run typecheck` 和 `node_modules/.bin/vite build` 构建渲染进程、主进程和 preload。[构建输出](../../../../test-results/chat-timeline/final/build.log)
- `node scripts/verify-harness-chat.mjs` 使用受控 IPC，覆盖主窗口、项目窗口和运行时窗口，分别为 375 和 1000 像素。
- `CHAT_TEST_CLAUDE_SETTINGS=1 CHAT_TEST_CODEX_MODEL=gpt-5.6-luna node scripts/verify-chat-timeline.mjs --live claude-code codex deepseek-harness antigravity` 使用真实后端和现有登录来源，会调用外部服务并消耗额度。[后端计数](../../../../test-results/chat-timeline/initial/live.log) · [实时结果](../../../../test-results/chat-timeline/initial/live-claude-code-codex-deepseek-harness-antigravity.json)
- `node scripts/verify-chat-timeline.mjs` 后接实跑临时目录的四个 JSON 文件，离线检查 4 后端 × 3 种记录 × 2 尺寸。另有 16 项独立反例、摘要方向与位置复验。[独立复验](../../../../test-results/chat-timeline/final/receipt.md) · [回放结果](../../../../test-results/chat-timeline/final/ui/checks.json)
- 补充生产检查使用构建后的页面与预加载脚本，在隔离的工作区和模拟 IPC 中载入真实记录。4 后端 × 3 类窗口均核对了子回复、子工具、摘要边界、面板布局与草稿保留。[12 组结果](../../../../test-results/chat-timeline/production/results.json)

[对照页](view.html)的 12 张图片在两种窗口宽度下均检查过切换、加载和原图链接。[24 组页面检查](../../../../test-results/chat-timeline/gallery/checks.json)

定位问题可对照[初验坐标](../../../../test-results/chat-timeline/initial/geometry.json)与[最终坐标](../../../../test-results/chat-timeline/final/geometry.json)。仓库证据只保留测试状态、截图、检查脚本与汇总，不写入真实原始协议流、认证值或展开的思考正文。
