# 个人对话与按需连接的独立验收

**修订 1 通过。** 10 项验收场景和 4 项设计约束全部通过。2026-12-31T03:07:47+08:00 完成核对。验收绑定本地隔离版本 `ed48e5999f41a79cc57f80cef5b932a8c1295c2d`，代码基线为 `48ca620ddce4e30f24dc034932154825559b50fb`。这两个编号分别记录验收副本和共享仓库基线，未在用户分支执行提交或推送。

[查看实际界面](view.html) · [查看独立验收原件](evidence/independent/verification.md) · [查看机器记录](checks.json)

## 验证了什么

独立验收在新的工作副本中执行。实际启动 Electron，使用主进程、预加载、渲染界面、本地存储和 Rust 记忆服务。测试使用临时主目录、合成项目和本地 CLI 替身，安装源、账号、登录状态及模型回复受控。没有使用日常数据、访问真实模型、扣减用量或更改系统安装。未验证外部账号权限、网络服务、真实模型质量、语音识别或分发包。

独立验收共通过 276 项自动化测试及补充检查，完成 25 次冷启动并保留 58 张截图。边界测试首轮通过 189/191，两项群聊写盘测试超时。独立验收保留了首轮记录，按原时限复跑完整文件，50/50 通过。重复用例只计一次。在同一验收副本核对 472 个产物，起止版本和文件校验值相符。归档前再次逐项比较共享工作区与验收快照的 946 个实现文件。

| 场景 | 触发条件 | 结果 | 观察 |
| --- | --- | --- | --- |
| [AC-PERSONAL-001](evidence/independent/personal/report.json) | 没有项目、工具或 Node.js | 通过 | 能写草稿，从全局入口往返。启用模型前没有新线程或模型请求。 |
| [AC-PERSONAL-002](evidence/independent/personal/report.json) | 无项目发送和重开 | 通过 | 唯一已确认工具可预选。两次进程各发一次，沿用同一条会话，未发草稿与历史分开。 |
| [AC-PERSONAL-003](evidence/independent/continuity/report.json) | 项目和个人对话并存 | 通过 | 新增、置顶、归档和再次进入个人对话。移走最后一个项目仍可继续聊，交替发送时内容各自保留。 |
| [AC-PERSONAL-004](evidence/independent/verification.md) | 目录与会话归属 | 通过 | 主进程拒绝错配目录、跨入口续聊和非主窗口请求。个人对话不会自动获得项目文件或资料库授权。 |
| [AC-PERSONAL-005](evidence/independent/journey/report.json) | 旧数据和恢复 | 通过 | 先恢复旧工作区。清空后不复活旧记录。个人目录暂不可用时，即使第一次重试失败，也能在修复后恢复原稿和历史，并保留打开的项目对话。 |
| [AC-PERSONAL-006](evidence/independent/verification.md) | 识别四类工具 | 通过 | 分别检查安装、启用、账号和本机协议。保留主动停用，未确认的账号单独标注。 |
| [AC-PERSONAL-007](evidence/independent/personal/report.json) | 多工具和偏好失效 | 通过 | 保留对话、草稿、项目与全局偏好。没有偏好且有多个候选时先选。原选择不可用时不会静默换工具或换付费账号。 |
| [AC-PERSONAL-008](evidence/independent/personal/report.json) | 缺少运行环境 | 通过 | 可选择已有账号或添加 API 模型。需要时才说明和准备工具专用环境。允许取消，安装失败可重试。聊天不要求 Git。 |
| [AC-PERSONAL-009](evidence/independent/continuity/report.json) | 启用、登录和修复路径 | 通过 | 修好后返回原稿，过时的检测结果不能改变当前选择。登录后点发送才产生一条请求。 |
| [AC-PERSONAL-010](evidence/independent/personal/calls.jsonl) | 主动测试模型 | 通过 | 说明可能产生用量，取消即停止。确认后只发送一次固定短消息，未附带草稿、历史和项目文件，不写入聊天。 |

| 设计约束 | 结果 | 独立核对内容 |
| --- | --- | --- |
| DI-1 | 通过 | [工作区、迁移和恢复](evidence/independent/shell/phase-markers.json)保留个人入口的独立身份，避免用空工作区覆盖旧数据。 |
| DI-2 | 通过 | [个人与项目交替发送](evidence/independent/continuity/report.json)验证目录、权限、历史和会话归属。 |
| DI-3 | 通过 | [首次使用与选择](evidence/independent/personal/report.json)区分可执行、可登录和模型回复，保留主动停用与明确偏好。 |
| DI-4 | 通过 | [受控试发记录](evidence/independent/personal/calls.jsonl)与重试过程验证用户发起、当前目标、草稿保留和请求次数。 |

## 发现和修复

早期独立验收中，个人目录不可用时仍将“新增项目”作为主操作。修正提示后，桌面回归又发现恢复时会跳离当前项目线程。最终版本中，无项目时主区提供个人存储提示和重试入口，有项目时在侧栏恢复。重试只补回缺失的个人对话，不重新载入项目聊天内容。测试在第一次重试失败前输入新文字，恢复后再次核对当前项目、回复、草稿和历史。旧版本检查没有计入本轮通过数。

[个人存储异常](evidence/independent/personal/storage-unavailable.png) · [恢复个人入口](evidence/independent/personal/storage-recovered.png) · [项目内重试](evidence/independent/journey/storage-project-unavailable.png) · [恢复后仍在当前项目](evidence/independent/journey/storage-project-recovered.png)

## 开发自检与全仓回归

- `npm run typecheck` 和 `node_modules/.bin/vite build` 通过，包含渲染界面、主进程及预加载脚本。Vite 有体积提示。
- `npm run audit:omni-controls -- --check` 检查了 715 个原生控件及 157 个自定义控件，遗漏 0。`npm run audit:omni-manual-readiness` 的 9 项检查通过。
- 单独执行个人对话、项目与私有记忆、项目与工作台草稿流程，分别完成 13、4、6 次冷启动。开发自检和独立验收分开计数。另在常规、深色和窄屏窗口中逐一切换界面图示，27 项显示与切换检查均通过。
- 各组内的测试文件逐一执行。[回归记录](evidence/suite.json)涵盖 133 个测试文件。首轮分组执行共 1,556 项，通过 1,549 项，失败 4 项，跳过 3 项。在同一快照逐项复跑首轮失败的用例，未修改原有时限和断言。默认关闭的微信 PDF、合成视频和文章翻译用例使用项目现有 Python 依赖和离线样本补跑。按用例名去重后，1,555/1,556 通过，1 项失败，0 项跳过。其中聊天、模型、权限和项目归属等 465 项在重点组内，首轮均通过。
- 群聊写盘用例随完整文件复跑 50/50 通过，静态页面构建随完整文件复跑 23/23 通过。
- **全仓剩余 1 项失败。** [本次记录](evidence/runtime-candidate.log)和[改造前基线](evidence/runtime-baseline.log)均在 `electron/local-app-runtime.test.mjs:401` 未能在 1 秒内识别持有临时 Next.js 开发锁的进程。该模块的 17 个源文件和测试文件与基线逐字节一致。两次都返回空列表，基线对照不计入通过数。单独测量时，系统查找同类临时文件的持有进程有多次超过 4 秒，详见回归记录中的 `timingContext`。这些计时不计入测试总数。此项属于本地网页开发进程接管，与本次个人对话的 10 个正式场景分开记录。未更改该模块或放宽时限。
- 模板的 `validate_electron_foundation.py` 要求 `electron-vite` 工程。实际项目使用 `vite-plugin-electron`，模板检查与原基线均报告同样的 5 项差异，输出按字节比较一致。真实构建与桌面启动另行验证。

## 复核版本

[版本与摘要](evidence/snapshot.json) · [实现文件校验值](implementation.sha256) · [产物校验值](evidence/build.sha256) · [随附独立证据校验值](evidence/independent/files.sha256)

本机原始记录和独立副本的 Git bundle 位于 `test-results/personal-chat/ed48e5999f41/`。重现时从独立副本和临时资料目录运行，避免在日常资料环境使用故障场景。完整命令与独立证据路径见[原始报告](evidence/independent/verification.md)。
