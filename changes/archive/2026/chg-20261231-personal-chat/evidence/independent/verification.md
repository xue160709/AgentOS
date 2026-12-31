# 个人聊天与工具接入 · 独立正式复验

- 变更 `chg-20261231-personal-chat`，revision `1`，验收日期 2026-12-31（UTC+8）。
- 固定 `verify_commit` 为 `ed48e5999f41a79cc57f80cef5b932a8c1295c2d`。仅以该提交内本变更的 `ExampleMapping.md`、`product.md` 与 `design.md` 为合同，覆盖 AC-PERSONAL-001 至 010 和 DI-1 至 DI-4。
- 角色为独立 Verifier。只复用隔离测试脚本并增加断言，全部结果来自当前副本的新执行。开发自检和其他提交的结果不计入本次判断。

**结论为 PASS。** 10 条场景与 4 条设计不变量逐项通过，最终无失败、跳过或被替代项。首轮边界回归有两项计时超限，保留原始失败并按原时限重跑整个文件，按用例名去重后共 276 项 Node 检查通过。真实 Electron 共计 25 次冷启动和 58 张截图。未发现阻塞本次变更的产品缺陷。

个人目录无法使用时，用户现在可以直接重试。无项目时明确说明无需添加项目。已有项目时，恢复入口位于侧栏，现有项目的回答和正在编辑的草稿均保留。存储故障、重试和恢复没有额外触发聊天或模型请求。

## 版本、产物和隔离

- macOS arm64，Node.js v26.8.1，Electron 30.5.1，Vite 5.4.21。独立 Git 副本，依赖为副本内的真实目录。使用已构建的生产应用、预加载脚本、渲染器与本地 Rust 程序。无共享开发服务器。
- 起止分别执行 `git rev-parse HEAD`、`git status --porcelain`、revision 检查、`shasum -a 256 "$manifest"`、`shasum -a 256 -c "$manifest"`，其中 `manifest` 指向工作单给出的构建清单。清单自身 SHA-256 为 `f3e863958fc6707530077b5f3867b8ec353d8c13b98b36090b028963eef08a51`。检查结果见 [起始环境](start-environment.log)、[起始产物](start-artifacts.log)、[结束环境](end-environment.log)、[结束产物](end-artifacts.log)。
- 每组命令从固定副本根目录串行启动。用 `env -i` 仅传入 PATH、组内独立 HOME、USERPROFILE、XDG_CONFIG_HOME、系统 TMPDIR、中文 LANG、SHELL 和 `npm_config_offline=true`。桌面脚本再创建各自的随机临时目录，拷贝生产产物，使用合成的主目录、配置和项目。桌面套件之间无共享状态，同一套件内按场景要求共享隔离配置以验证重启。
- 真实执行 Electron 隐藏窗口、渲染器控件、主进程、跨进程通信、工作区与草稿落盘、冷启动和本地记忆读写。外部 AI CLI、登录、模型回复、安装源、目录选择及操作系统确认使用本地替身或受控输入。shell 部分运行环境错误由夹具注入。无真实账号、付费请求、在线安装、系统安装、发布、推送或交互式真机人工操作。未检验第三方服务可用性、真实计费和网络性能。

## 串行执行记录

下表列出实际命令。每组保留同名的 `.stdout`、`.stderr` 和 `.exitcode` 原始记录。Node 使用 zsh 的大括号展开，所有运行启用独立的临时用户目录。

| 原始记录 | 命令 | 退出码 | 范围与结果 |
| --- | --- | --- | --- |
| [node](node.stdout) | `node --test --test-concurrency=1 electron/{personal-chat,first-use-models,first-use-navigation,cli-management,desktop-seam,thread-chat-state-store}.test.mjs` | 0 | 79 / 79 |
| [boundaries](boundaries.stdout) | `node --test --test-concurrency=1 electron/{bot-commands,group-threads,project-chat-broker,project-chat-ipc,project-chat-runtime-services,settings-project-path}.test.mjs` | 1 | 189 / 191。两条等待超时，详情见下文。 |
| [supplement](supplement.stdout) | `node --test --test-concurrency=1 test-results/personal-formal/supplement.test.cjs` | 0 | 3 / 3 |
| [scope](scope.stdout) | `node --test --test-concurrency=1 test-results/personal-formal/scope.test.cjs` | 0 | 3 / 3，含独立恢复冲突补测。 |
| [personal](personal.stdout) | `node scripts/verify-first-use-journey.cjs --personal` | 0 | 13 次冷启动，22 张截图。 |
| [journey](journey.stdout) | `node scripts/verify-first-use-journey.cjs` | 0 | 4 次冷启动，11 张截图。 |
| [shell](shell.stdout) | `node scripts/verify-first-use-shell.cjs` | 0 | 6 次冷启动，15 张截图。 |
| [continuity](continuity.stdout) | `node test-results/personal-formal/continuity.cjs` | 0 | 2 次独立补充冷启动，10 张截图。 |
| [boundaries-retry1](boundaries-retry1.stdout) | `node --test --test-concurrency=1 electron/group-threads.test.mjs` | 0 | 新隔离目录中重跑完整文件，50 / 50。 |
| [review](review.stdout) | `node test-results/personal-formal/review.cjs personal journey shell continuity` | 0 | 核对报告、截图、进程、会话、确认、IPC、模拟调用和产物标识。 |
| [node-review](node-review.stdout) | `node test-results/personal-formal/check-node.cjs boundaries-retry1` | 0 | 核实初次失败栈、复跑覆盖范围及 276 个唯一测试名。 |

每组桌面进程正常退出后，分别执行 `node "$out/archive-run.cjs" personal`、`node "$out/archive-run.cjs" journey`、`node "$out/archive-run.cjs" shell`、`node "$out/archive-run.cjs" continuity`，`out=test-results/personal-formal`。四次退出码均为 0。复核 [personal](personal.archive)、[journey](journey.archive)、[shell](shell.archive)、[continuity](continuity.archive) 的实际加载副本，每组 471 份文件全部符合清单。应用按当前锁定版本使用 `agentos-memory` 和 `agentos-memory-desktop` 两个 Rust 程序，未向桌面夹具分发旧名 `userbank-memory`。它仍包含在上文的 472 项起止全量核验中。

## 验收场景

| 编号 | 结论 | 实际行为与证据 |
| --- | --- | --- |
| AC-PERSONAL-001 | PASS | [空白首屏](personal/empty-no-tools.png)保留侧栏、个人输入框与连接操作，无初始化表单或选目录要求。[空白环境](personal/empty.json)中编辑后进入设置、记忆、资料库再返回，草稿仍在，未发消息或执行安装。 |
| AC-PERSONAL-002 | PASS | 仅一个可用工具时预选 Codex。核对[首答与另存的草稿](personal/personal-first-reply.png)、[重开后的两轮问答](personal/resume-continued.png)及[调用明细](personal/calls.jsonl)，两个进程恢复同一线程和会话，每次仅一条 chat IPC、新增一条工具请求。 |
| AC-PERSONAL-003 | PASS | [两条个人聊天](personal/organize-pinned.png)的置顶及归档状态经存储回读核实。添加项目后往返检查两份草稿，[移除最后项目](personal/organize-removed.png)后从个人栏找回原聊天。另在[独立连续操作](continuity/login.json)中交替发送，逐条对照消息归属，再移除最后项目并成功发送。 |
| AC-PERSONAL-004 | PASS | [主组](node.stdout)拒绝目录替换和会话挪用。[独立权限检查](supplement.stdout)验证个人入口不能借用项目默认、搜索、附件、跨项目认知和窗口权限。[边界组](boundaries.stdout)与[群聊完整文件复跑](boundaries-retry1.stdout)覆盖 Bot、群聊、资料库授权及非主窗口拒绝。[独立调用明细](continuity/calls.jsonl)中只在项目请求看见项目名。 |
| AC-PERSONAL-005 | PASS | [迁移与恢复](node.stdout)涵盖导入失败、保留显式设置、进行中项目聊天和活动标签。[独立补测](scope.stdout)验证空列表、过期快照和跨作用域 ID 冲突。[无项目故障](personal/storage.json)、[当前项目故障](journey/storage-project.json)均经失败后原处重试恢复，无额外发送。[清空重开](personal/clean-restart.json)及[清空后再次发送再恢复](continuity/recovery.json)均没有复活旧记录。 |
| AC-PERSONAL-006 | PASS | [四种工具的检测及登录](node.stdout)覆盖未设置与主动关闭、手动路径、损坏或不支持的副本、未知账号、协议和安装状态分离。[未启用](personal/disabled-next-action.png)、[待登录](personal/login-next-action.png)分别给出匹配操作。前五个进程的模型调用累计为零。 |
| AC-PERSONAL-007 | PASS | [单工具三型号补测](supplement.stdout)依据工具默认值预选，绑定或草稿目标失效时保留原选择并阻止替换。[两个候选](personal/choice-choose.png)先选后发，选择本身不建线程。[优先级检查](node.stdout)覆盖项目和显式全局偏好、独立账号和手动改选。 |
| AC-PERSONAL-008 | PASS | 空环境展示[四类账号和 API Key](personal/empty-compact.png)，可进入[个人模型](personal/empty-provider.png)。核对 [Codex 确认](personal/empty-confirm.png)与[专用 Node.js 和 npm 提示](personal/empty-private-runtime.png)，取消后稿件仍在。离线测试验证私有依赖、完整性、安装失败回滚及重试。[安装与 Git 检查](node.stdout)结合缺 Git 环境下的个人发送记录。 |
| AC-PERSONAL-009 | PASS | [启用](personal/disabled.json)、[登录](personal/login.json)和[路径修复](personal/bad-path.json)均回到原稿，发送 IPC 和模型调用均为零。旧检测结果与新路径冲突时丢弃。[连续操作](continuity/login.json)另外确认登录后等待手动发送，首条仅发一次。 |
| AC-PERSONAL-010 | PASS | [主动测试](personal/probe.json)先取消再确认，核对工具、型号、额度提示和默认取消，累计调用从 3 增至 4。唯一新增请求携带固定短文本 `Reply only with OK.`，标签仅 test，目录及会话独立，无聊天写入，原稿见[测试结果](personal/probe-test-replied.png)。[失败重试和目标变更](supplement.stdout)与[重复点击及工具限制](node.stdout)均通过。 |

## 设计不变量

| 编号 | 结论 | 实际行为与证据 |
| --- | --- | --- |
| DI-1 | PASS | [工作区迁移](node.stdout)先保留真实项目，唯一内部入口由主进程维护。[项目范围探测](scope.stdout)验证项目专用运行环境、网页标签绑定、侧栏排序、项目设置、项目应用助手及协作均排除个人身份。恢复时仅补回个人范围，旧快照、重复身份、重复线程和跨运行环境冲突均不覆盖工作中的项目。 |
| DI-2 | PASS | 两种入口经过同一主窗口输入框与聊天 IPC。[交替操作](continuity/report.json)核对个人、项目的消息、请求标签、目录和会话，来回切换与删除项目均保留归属。[权限检查](supplement.stdout)只在个人目录读取允许的上下文，拒绝隐式项目搜索、资料授权和跨项目感知。 |
| DI-3 | PASS | [四类工具服务与模型逻辑](node.stdout)直接覆盖查找、手动路径、启用、账号和协议状态及项目和全局偏好。[多型号选择](supplement.stdout)验证已绑定对话和草稿优先、原目标失效不改投。选择、检测和重开没有静默调用。 |
| DI-4 | PASS | 查看[输入框旁接入](personal/empty-no-tools.png)、[设置确认](personal/empty-private-runtime.png)、[登录](personal/login-next-action.png)与[主动测试](personal/probe.json)。按需确认依赖，取消不请求，明确确认才测试，返回后保留原稿。通过[无自动重试与目标再校验](supplement.stdout)及[作用域冲突补测](scope.stdout)。 |

## 桌面观察与调用复核

1. [个人旅程](personal/report.json)的 13 个阶段依序为 empty、disabled、login、bad-path、choice、personal、resume、organize、storage、personal-again、probe、cleared、clean-restart。模型替身累计调用为 `0,0,0,0,0,1,2,3,3,3,4,4,4`。前三次聊天均使用个人工作目录，前两次共用一个会话，第三次独立。第四次为显式连接测试，使用独立临时目录及会话。确认两次，先取消再确定。三次聊天提交 IPC，测试不进入聊天历史。
2. [项目旅程](journey/report.json)中 first、return、reopen、storage-project 的累计调用为 `1,2,2,2`，对应 1 次 chat 和 1 次 aside。旁聊使用已完成的问答和当前问题，未包含原稿或私人笔记。核对[主项目回复](journey/first-reply.png)、[私有笔记](journey/first-private-note.png)、[带回草稿](journey/return-append-only.png)和[重开稿件](journey/reopen-restored-draft.png)。
3. [无项目时故障](personal/storage-unavailable.png)明确写“无需添加项目”，主操作只有重新打开个人对话。第一次重试仍不可用。恢复合成目录后，[重试成功](personal/storage-recovered.png)显示原个人草稿、可用型号和侧栏历史。两条线程 ID 保持不变，包括归档记录。项目模式中故障仅在侧栏提示，核对[故障时编辑](journey/storage-project-unavailable.png)及[恢复后编辑](journey/storage-project-recovered.png)，仍选中“周末读书会”的同一对话，已有回答和含“（正在编辑）”的两行草稿均保留。两组故障阶段均无新聊天、旁聊、测试或额外确认。
4. [独立连续操作](continuity/report.json)从未登录开始，[主动发送](continuity/login-after-login.png)后[进入项目](continuity/login-project-chat.png)，[回到原个人对话](continuity/login-alongside-project.png)，随后[移除最后项目继续发送](continuity/login-after-project-removed.png)并[清空后重新发送](continuity/login-after-clear.png)。5 次 chat IPC 对应 5 次请求和 4 个会话。第 1 与第 3 次复用同一个人会话，仅第 2 次项目请求含项目名标签。再冷启动后观察[首次故障](continuity/recovery-unavailable.png)、[重试仍失败](continuity/recovery-still-unavailable.png)和[恢复后](continuity/recovery-reopened.png)，只有清空后的新聊天被恢复。前两帧的故障区域均仅有一个主要操作，无新增项目提示。此进程未发送，累计调用保持 5。
5. [外壳场景](shell.stdout)确认首次进入、项目切换、文件操作、导航、失败恢复及旧模式重开。人工查看[首屏](shell/shots/01-personal.png)、[工具面板](shell/shots/02-tools.png)、[全项目文件检索](shell/shots/06-all-projects.png)和[项目设置](shell/shots/11-project-settings.png)。shell 不生成 report.json，记录 [6 个阶段标记与各自运行标识匹配](shell/phase-markers.json)及[索引工作线程状态](shell/workers.json)，启动 2 个，退出时活动 0。未导出运行令牌。
6. [汇总审计](review.stdout)核对产物和脚本摘要、19 个不重复的报告进程号、所有分阶段 JSON、每次累计调用与原始 jsonl 前缀、IPC 类型、确认计数和截图文件。三个带明细的套件合计 9 次 chat、1 次 aside 和 1 次独立连接测试，共 11 次受控模型调用。shell 的 6 个阶段单独核验，无逐次模型调用日志，不纳入该计数。

## 异常、复跑和剩余边界

- [初次边界回归](boundaries.stdout)退出 1。仅 AC-BOT-008 的 request、plan 两例出现 `Timed out`，均停在 `electron/group-threads.test.mjs:1441` 的 `h.idle()`，由 `scripts/group-harness.mjs:70` 的等待上限触发，尚未进入尾标业务断言。总耗时分别约 5.68 秒和 6.95 秒。夹具内局部等待上限 4 秒，不等同于每例总耗时。[主机负载采样](host-load.log)中 10 核空闲占比多次为零，符合排队导致的等待超时。未改代码、计时、断言或测试过滤条件。
- 桌面进程退出后以全新 HOME 执行 [boundaries-retry1](boundaries-retry1.stdout)。50 项全部通过，原两例总耗时约 5.23 秒和 2.99 秒，尾标、4 次请求和结束状态断言均执行。按名称用复跑文件的 50 个结果覆盖初次同名结果，保留首轮其他 141 项。合计 79 + 141 + 50 + 3 + 3 = 276，未把重复项累计为新用例。
- [个人旅程退出诊断](personal-shutdown.log)显示 storage 进程 60256 经过 90 秒时仍为可运行态，累计 CPU 约 0.98 秒。该进程随后自行正常退出，未超过桌面脚本的 180 秒上限。所有桌面组均为首轮完整执行，未重跑。首次在受限环境读取该进程状态被拒绝，经授权仅对该隔离测试进程做只读诊断。
- [Node 输出](node.stdout)含 localStorage 实验性警告，[scope 输出](scope.stdout)含内存中 CommonJS 补测打包时未执行分支的 import.meta 警告。桌面按原产物加载。测试禁用系统快捷键注册，日志可见对应提示和偶发 GPU Helper 沙盒资源告警。故障夹具故意用普通文件占用个人目录，初试与第一次重试均触发 `unsafe-home-directory`，恢复后成功。shell 另有预期的缺模型创建错误。详见 [personal](personal.stderr)、[journey](journey.stderr)、[continuity](continuity.stderr)、[shell](shell.stderr)。
- [重开历史](personal/personal-again-restored.png)、[刚清空](personal/cleared-cleared.png)、[项目重开](journey/reopen-restored-draft.png)等截图中仍可见模型读取过程，仅用于核对历史或稿件。就绪状态以[续聊完成](personal/resume-continued.png)、[再次重开空历史](personal/clean-restart-empty-history.png)和[项目恢复](journey/storage-project-recovered.png)等完成画面为据。shell 工具页能看到本机 Git 版本，此夹具屏蔽四种 AI CLI。无 Git 证据来自单独的个人旅程，见[专用依赖确认背景](personal/empty-private-runtime.png)。
- 起止 Git 状态均为空，构建清单比对退出 0，两份产物校验日志逐字节相同。证据只写入指定证据目录和脚本自己的临时目录。未改动产品、合同、依赖、构建、TODO、PRD、共享汇总或 Git 状态。未访问真实项目、用户聊天、真实模型账号或外部服务。全仓回归和归档由协调者单独处理。
