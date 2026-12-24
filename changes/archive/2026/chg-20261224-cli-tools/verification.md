# 模型与工具 · 独立正式验收

2026-12-24 · 第 1 版 · 通过后归档 · Electron 30.5.1、Node 26.8.1、macOS 27.0 arm64

**复验通过。** [9 个验收场景](ExampleMapping.md)和[4 项设计约束](design.md)均通过，失败、跳过、阻塞各 0。验收员使用独立干净副本，从未修改产品、合同或原有断言。两轮起止 Git 状态均干净。工作区的产品改动按文件摘要与复验快照核对，归档和说明文件在复验结束后更新。

| 版本 | 结果 |
| --- | --- |
| 工作区基线 `1493afcd4bd6bef3fcceabfec6444eaf1605c724` | 产品修改保留在工作区，未在主仓库提交或发布 |
| [独立初验](result-1.json) `01c3aa68c700a8624e24ebfa9d105e734e788ab7` | 8/9，设计约束 4/4。默认 Claude Code 2.1.39 在首个请求前退出，阻止归档 |
| [独立复验](result-2.json) `d3aeb63c4afb0996e7b6912ac829a79033849576` | 9/9，设计约束 4/4。重跑全部场景、原始失败路径和两版完整操作，16 份命令日志均退出 0 |

复验使用同一份合同。验收场景文件的 SHA-256 为 `c092dce40f785fd1e101b0f3cd43d614481c48b84c365d12494b88d348eb0e0a`。首轮失败源于旧版不支持 `--forward-subagent-text`，握手成功未能反映普通聊天的参数差异。修复后通过实际程序的帮助信息按能力传参，程序换版后重新判断。没有自动换路径或重发请求。旧版缺少上下文查询能力时，按最后一条主模型响应估算并显示「≈」。子代理正文取决于本机程序实际返回的内容。

## 验收员逐项结论

下表文件名相对本地证据目录 `test-results/cli-tools/formal-2/verifier`。两个原始报告分别位于 `formal-1/verifier/report.md` 和 `formal-2/verifier/report.md`。各自的同级 `coordinator` 目录保留构建和全局回归日志。离线交付页附[关键窗口](view.html)。

| 项目 | 通过依据 | 证据 |
| --- | --- | --- |
| AC-CLI-001 | 空环境只显示安装。多份程序按选择运行，路径失效不会换程序。可以全部停用，重载仍保留 | `ui/results.json`、`keyboard.log`、`targeted.log` |
| AC-CLI-002 | 四个工具经真实管理器、临时安装目录与受控发行源完成安装、核对和自动启用。覆盖取消、依赖缺失、重试与拒绝重复安装 | `installer.log`、`ui.log` |
| AC-CLI-003 | 24 小时缓存和手动检查可区分最新、失败和有更新。未知来源转官方指引，检查不会触发安装 | `targeted.log`、`ui/tools-07-available.png` |
| AC-CLI-004 | 待批期间连续三次更新，允许、拒绝仍回到原会话，结束后只更新一次。四个工具各完成一次受控升级。换文件、坏包、保存失败保留旧版 | `approval-wait.log`、`installer.log`、`targeted.log` |
| AC-CLI-005 | 非主窗、子帧、附加下载地址、异常版本与摘要均被拒绝。敏感输出未交给界面，捕获日志未发现测试密钥 | `routes.log`、`keyboard.log`、`final-state.log` |
| AC-CLI-006 | 聊天、项目和 Skill 保留账号与型号。工具缺失时可查历史，发送前阻止写入和执行。恢复工具或明确改选后可继续 | `models-ui/results.json`、`ui.log`、`targeted.log` |
| AC-CLI-007 | 依赖、锁和构建产物无 Claude SDK 和内置程序。Claude 缺失或关闭时不会启动，Codex 仍能单独运行，语音模型路径有明确反馈 | `packagecheck.log`、`routes.log`、`final-state.log` |
| AC-CLI-008 | 旧版原始失败路径 2/2。两版 Claude 各带 Codex 和 DeepSeek Harness 完成一组 10 轮。指定接口、账号、型号、续聊、异常、恢复和取消均核对。Antigravity 只保留自带模型 | `shared-default-claude.log`、`shared.log`、`shared-current.log`、`routes.log` |
| AC-CLI-009 | 两版 Claude 均验证写入、拒绝、目录边界、问答、差异、检查点、撤销、状态、项目 MCP 和应用搜索错误回传。子代理与搜索成功使用受控数据 | `claude-default.log`、`claude-current.log`、`context.log`、`routes.log` |

| 约束 | 通过依据 |
| --- | --- |
| DI-1 | 实际 Electron 窗口核看中文浅深主题和英文 700 像素宽度，Tab、Enter、空格及设置重载通过 |
| DI-2 | 管理操作由主窗口受控发起，状态可以跨页面恢复，按工具互斥并验证来源 |
| DI-3 | 原配置迁移、启用偏好、本机状态、模型目录、账号保护和主进程发送检查一致 |
| DI-4 | Claude 只运行所选本机 CLI，权限、撤销和续聊关联原会话，命令行没有个人密钥 |

## 构建与复测

下列复验命令退出码均为 0。定向测试与全局测试有重叠，窗口组也有重复覆盖，分别列示。

| 操作 | 结果 |
| --- | --- |
| `npm run typecheck`、`node_modules/.bin/vite build` | 类型检查和生产构建通过 |
| `node --test --test-concurrency=1 --test-timeout=60000 electron/*.test.mjs` | 647/647，零跳过。独立验收员另选 7 个测试文件通过 92/92 |
| `npm run audit:omni-controls`、`npm run audit:voice-phrases` | 294 个原生和 60 个自定义控件无缺口。540 句按既有预期检查无失败，含 35 条原已标为未实现的短语 |
| `npm run build:speech-cli`、`electron-builder --dir --mac --publish never`、`node scripts/verify-cli-package.mjs <Resources>` | 使用本机 Electron 分发目录，关闭公证、自动选择签名和 npm 重建。扫描 13,463 个 ASAR 条目及 27 项外部资源，未见 Claude SDK 或内置 Claude |
| `electron scripts/verify-voice-window.cjs --cli-tools --project-chat` 和 `--shared-models --project-chat` | 生产渲染层和 preload、受控 IPC，工具窗口 3/3，模型窗口 8/8。独立键盘扩展组 4/4 |
| `node scripts/verify-claude-cli.mjs`、`node scripts/verify-shared-models.mjs` | Claude Code 2.1.39、2.1.314，Codex 0.177.3，DeepSeek Harness 0.2.2-rc.5。真实进程连接本机回环服务，合成凭据。每条协议连续两轮 |
| 验收员独立运行安装、审批等待、主窗权限、语音、状态投影和键盘探针 | 原始探针、命令及结果均保存在每轮的验收员目录 |

首轮全局回归在新副本中缺少 Git 忽略的本地应用测试锁文件。补入原工作区同一份 229 字节夹具后，首轮 645/645，第二轮使用相同夹具。首轮仓库内临时目录触发 Codex 写入项目可信状态，改为仓库外临时目录后原断言通过。临时环境与断言调整记录详见初验报告，正式合同未变更。

## 开发自检和使用边界

- 实现前记录失败测试于 `test-results/cli-tools/self/red.log` 和 `transactions-red.log`。复现旧版问题见 `old-claude-red.log`，修复后见 `old-claude-assert.log`、`old-shared.log`。
- 开发自检运行 `node scripts/verify-cli-downloads.mjs --download` 连接官方渠道，隔离目录内下载并核实 Claude Code 2.1.358、Codex 0.180.0、DeepSeek Harness 0.3.0-rc.4 和 Antigravity 1.6.4。首次 Claude 下载超时，调整大文件下载时限并单独重试成功。另用 `--npm-update` 从临时旧安装更新到官方 Claude 和 Codex 软件包。日志为 `downloads.log`、`download-claude.log`、`npm-update.log`。这些联网自检与正式验收的受控发行源分开记录。
- 真实下载和运行只涉及临时目录，没有改变用户已有安装或登录。未测试真人浏览器授权、真实计费服务、在线搜索结果、Homebrew 实机升级、系统权限对话框、发行签名与公证、Windows 或 Linux 实机。应用等待自己管理的任务，无法感知其他应用正在使用同一程序。Homebrew 开始升级后由它管理事务和恢复。
