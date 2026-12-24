# 三工具共享个人模型 · 独立正式验收

2026-12-24 · revision 1 · Electron + React + Vite · project-verify

## 最终结论

[7 项 P0 场景](ExampleMapping.md)和 [4 项设计约束](design.md)均通过。失败、跳过和阻塞均为 0。未覆盖的外部环境列在下方。主工作区同时在开发聊天时间线，独立验收使用单独的 Git 副本，仅包含本次模型变更。

| 版本 | 内容 | 结论 |
| --- | --- | --- |
| `0639906e42ba3f4363515770bc89bf7bb405d137` | 主工作区基线 | 两轮共用 |
| `730beae8aef5568aeeb57f8381e4a6f6729c6993` | 初验 | 6 通过，AC-KEY-006 与 DI-3 失败 |
| `284f891789b434be09331fc72549c81a75c4cd93` | 复验 | 7 通过，4 项设计约束通过 |

两次验收由同一名独立验证者在不同隔离副本完成。复验前后工作区、暂存区均干净。场景文件的 Git 对象为 `5c60f3fcf685d250ebbd575e1fcec028202481fb`，设计文件为 `7421697f74ad67213661b059c3fdb38da27ed7c8`。合同和判定标准保持不变。

## 逐项证据

下表的文件名位于本机仓库 test-results 下的 shared-models/formal-2 目录。复验汇总文件为 verdict.json。evidence.sha256 中 43 个文件均已复核。

| 场景 | 结果 | 实测与证据 |
| --- | --- | --- |
| AC-KEY-001 | 通过 | 预设默认只需输入密钥，显示计费来源、型号和工具。完成前不保存，重开保留勾选和原账号。见 windows.log 和窗口 01 至 06、15 至 16 |
| AC-KEY-002 | 通过 | 自定义接口、拒绝、部分成功、重试、取消、重复点击及迟到回包。未启用工具仍可先保存。见 gui/results.json、electron.log 和 positive.log |
| AC-KEY-003 | 通过 | 同名个人账号与自带模型可区分。聊天、项目、Skill 的工具、账号、型号一致，AGY 仅保留原生候选。见窗口 07 至 09 和目录测试 |
| AC-KEY-004 | 通过 | 兼容工具保留同一选择。删除前提示影响，缺失绑定阻止发送，改选后恢复。见窗口 10 至 14 和默认账号测试 |
| AC-KEY-005 | 通过 | 真实 Claude Agent SDK、Codex app-server、DeepSeek Harness 向本地模拟服务完成 5 条路径各 2 轮流式对话。三工具先共用一个账号，另检查 DSH 的 Responses 和 Chat Completions，核对实际型号、认证、续聊与临时文件。见 adapters.log。自带登录分支使用测试夹具 |
| AC-KEY-006 | 通过 | 旧配置迁移、密钥更换、密文绑定、锁定保护和公开快照。两个旧预设新增接口前均零请求，强制保存被拒绝。重新输入后只使用新凭据。见窗口 17、legacy-observation.json、positive.log 和 electron.log |
| AC-KEY-007 | 通过 | 并发账号互不串用，错误信息、重定向、手动取消、队列取消及临时补丁清理均有断言。见 electron.log、positive.log 与 adapters.log |

DI-1 对应窗口交互和 125 个双语键及占位符。DI-2 对应三入口绑定和受限目录。DI-3 对应主进程凭据、工具配置隔离与原始反例。DI-4 对应逐接口验证、迟到结果隔离和仅发送固定短文本的独立检查。

## 首轮发现与修复

最初，旧 DeepSeek 和 OpenRouter 的 Messages 账号扩展到 Responses 时可跨接口沿用密钥。独立验证者使用内存请求记录复现，初验脚本退出码为 1。修复移除了同域例外，并统一处理旧地址兼容字段。界面会提示重新粘贴密钥，取消保留原账号。新增两条单测均先复现后修复。两轮复现脚本的 SHA-256 均为 `c4fd1d5ddf9472be24d00ee4b9540a21f349e8aca832258ec1b01368962e3396`。复验原脚本退出码为 0，两个服务均未收到请求。

## 复验命令

使用隔离 HOME、测试项目与模拟凭据，以下七条命令退出码均为 0。完整环境变量、命令与逐项输出见本机 verdict.json 和同目录的日志。自检构建在隔离目录运行 `node_modules/.bin/vite build`，生成窗口检查使用的渲染与预加载产物。项目未定义 lint 命令。

```sh
npm run typecheck
npm run test:electron
node scripts/verify-shared-models.mjs
VOICE_TEST_OUTPUT="$PWD/test-results/shared-models/formal-2/gui" node_modules/.bin/electron scripts/verify-voice-window.cjs --shared-models --project-chat
node test-results/shared-models/formal-2/legacy-observation.cjs
node test-results/shared-models/formal-2/locale-and-evidence.cjs
node test-results/shared-models/formal-2/probe-observation.cjs
```

共 616 项自动化测试，8 组窗口交互，21 张窗口截图，10 轮流式调用。首轮证据保留在 formal-1。复验使用单独的正式证据目录。重新跑窗口检查时应换用新目录以保留原始记录。

## 验证边界

- 真实 Electron 窗口加载生产渲染与预加载构建，项目数据、IPC 处理、使用情况统计、服务商和系统加密存储由隔离夹具模拟。窗口截图为中文浅色、1100 × 720。收起的模型按钮会截短长账号名，展开可读全名。
- 凭据为合成数据。未访问用户的服务商账号、真实登录和系统钥匙串，未实测厂商计费、配额、图片或任意第三方模型的工具调用能力。未安装或分发应用。
- 额外集成检查在含并行聊天修改的工作区执行，独立于正式结论。全量测试在聊天时间线测试修改期间一度有 2 项失败，之后原用例和全套 625 项均通过，三工具本地模拟服务 10 轮再次通过。两组测试数不可相加。

[查看设置界面](view.html) · [任务与证据](TODO.md)
