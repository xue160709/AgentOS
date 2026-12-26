# 项目应用与 Agent SDK 独立验收

**结论为 34 项通过，失败 0 项，跳过 0 项。** 此结论只覆盖本次修订的 34 项验收条件。项目另有未通过的既有 Electron 框架检查和 4 项未执行的本地资料检查，详见末节。

## 受验版本和范围

- 2026-12-26，`chg-20261226-project-app-sdk`，revision 1，`verify_commit` 为 `c65fcf146010511bd70513a95b485b898c8eb4b3`，Git tree 为 `693bbbdf552bef6edabdbcbdb6ca5ffdf7149a3c`。
- 以隔离副本 `epsilon` 的 `changes/active/chg-20261226-project-app-sdk/ExampleMapping.md` 为行为合同。执行前后 `git rev-parse HEAD` 与 `git --no-optional-locks status --porcelain=v1 --untracked-files=normal` 均退出 0，提交相符且状态为空。未用早期版本的结果替代本版。
- macOS 27.0 arm64、Electron 30.5.1、Node.js v26.8.1、npm 11.19.0。核对交付索引 `checks.json` 和 `implementation.sha256`，受验副本 117/117 个文件逐个相符，清单 SHA-256 为 `13550a9ab75434de4a4de3e6e5dec71c95a99b36cb5be10f049224a860b8eddb`。另核对本版 main、preload、index.html 三个构建文件的摘要，均相符。主仓对照由主控完成。
- 独立验收方没有参与实现。本次仅写独立证据，不更改产品、契约、任务清单或其他执行者的记录。论文和项目场景使用合成业务资料。仅主控的真实模型试验使用已授权的 Codex CLI 登录状态。

## 执行与证据

以下命令以隔离副本的上级目录为起点。证据路径相对 `proof-epsilon/`，日志名后的数字为行号。交付摘录中的 `.log` 对应同名 `.txt`，`matrix.log` 对应 `matrix/summary.json`。原始目录保留更多截图和运行日志。

| 执行者与验证类型 | 命令或入口 | 结果 |
| --- | --- | --- |
| 独立验收方 · Electron 后台端到端 | `bash ./gui.sh epsilon independent command research-web research-native` | 外层退出 0，三项各退出 0。见 `independent/runs.tsv` 和三个场景各自的 `window.json`，均为后台且无窗口错误。 |
| 主控 · 开发态回归 | `bash ./gui.sh epsilon dev` 后接 `dev/runs.tsv` 所列场景 | 12/12 退出 0，含普通聊天、工作台、读写、关联与恢复、Web 视图及独立撰写的应用。 |
| 主控 · 包内资源回归 | `bash ./gui.sh epsilon package` 后接 `package/runs.tsv` 所列场景 | 11/11 退出 0。通过 Electron 测试入口加载 macOS arm64 应用的 app.asar 和随包资源。 |
| 主控 · 从空目录开发再修正 | `bash ./author-loop.sh epsilon dev-loop` | `dev-loop/exit.txt` 退出 0。两轮交流经 ACP 测试通道交给独立 Codex 工作线程。真实安装、构建和点击，故障由试验主动插入。 |
| 主控 · 真实模型界面 | `bash ./gui.sh epsilon live live-web live-native` | `live/runs.tsv` 两项各退出 0，Web、原生各两次真实纯文字请求。 |
| 主控 · CLI 验证 | 在受验副本运行 `node scripts/verify-project-app-live.mjs --live codex --local-login` 和 `node scripts/verify-project-app-live.mjs --dry-run` | `live/codex-group.log` 为 passed，9 次请求，94,698 tokens。另有四种 CLI 离线预检，各为 0 次请求。 |
| 主控 · 单元和集成 | `bash ./suite.sh epsilon`，开启 `AGENTOS_LONG_SERVICE_TEST=1` | `all.log` 为 1,302 通过，失败或跳过均为 0。独立阅读套件 `reader.log` 为 306 通过、0 失败、4 跳过。 |
| 主控 · 布局和包资源 | `bash ./panel.sh epsilon`、`bash ./pack-proof.sh epsilon` | `matrix.log` 共 160 例无失败。`package-check.log` 确认 20 个预编译原生入口、Web 构建和 ESM、CommonJS 多文件后端可用。 |

独立运行与主控运行合计 29 个场景退出 0（3 + 12 + 11 + 1 + 2）。CLI 模型记录、布局和单元测试另计。主控的单独日志只引用实际记录的状态和统计，不根据无报错输出推定单独命令的退出码。

## 逐项裁定

| 验收编号 | 结果 | 观察与判断 | 证据 |
| --- | --- | --- | --- |
| AC-APP-001 | PASS | **发现能力**　原生与 Web 均能找到研究员，服务清单区分可用和缺失项。真实注册表与同一宿主接口只给出已授权会话和公开的模型、技能、Bot、群聊与界面标签。 | `all.log:1002,1022,1181`、`independent/research-native/research.json`、`independent/research-web/research.json` |
| AC-APP-002 | PASS | **从空项目生成并修正**　空目录建立模板后，助手生成 API 2 Web 清单、Node 权限、两份依赖锁和前后端。测试插入缺失 CSS 引用，宿主报告 main.tsx 第 9 行。第二轮修复并就绪。复核 12 个文件哈希，后端 d3-array 汇总，D3 条形图两次点击分别显示 60+60 和 40+44，120 秒降至 84 秒，节省 36 秒、降幅 30%。 | `dev-loop/loop.json`、`dev-loop/04-chart-120-preview.png`、`dev-loop/04-chart-84-preview.png` |
| AC-APP-003 | PASS | **保留开发指南**　重开时保留手改指南和声明，现行接口、版本说明和编译类型来自宿主。旧原生入口仍可挂载。 | `all.log:965,975–977`、`dev/development/window.json`、`package-check.log` |
| AC-APP-004 | PASS | **多文件和资源**　嵌套代码、样式、图片、WOFF2 和 WASM 经快照、构建和资源读取。Web 重挂后数据仍在，缓存、模型、虚拟环境和用户资料分隔。字体只核对路径和字节。 | `all.log:967–969,1131–1132,1187`、`dev/web-view/run.log`、`package/web/web.json` |
| AC-APP-005 | PASS | **发布故障和回退**　开发及打包环境分别触发无效清单、构建失败、首屏空白，旧版本仍可用。新版本就绪后主动回退保留批注和未发布源码。 | `dev/web/web.json`、`package/web/web.json`、`all.log:1071–1072,1182` |
| AC-APP-006 | PASS | **核对变更再授权**　依赖增删和锁的变化可见。拒绝时未执行构建和应用钩子。授权中修改源码或替换目录会中止或重审。完整 Node 代码另行提示本机权限。 | `all.log:966,1072,1084–1087,1175,1179–1180`、`dev-loop/loop.json` |
| AC-APP-007 | PASS | **分别审批**　安装锁定包时默认禁用生命周期脚本，网站、安装脚本、本机服务和工具分别确认。拒绝工具时没有发送。缺少系统程序需手动处理，宿主不执行系统安装。 | `all.log:970–971,1005,1108,1134,1175,1180–1181`、`dev/sdk/window.json` |
| AC-APP-008 | PASS | **隔离 Web 视图**　实际 WebContentsView 读取许可资源。普通预览不能调用应用接口，跨分区、未准许的导航和弹窗被拦截。撤权和卸载后旧视图释放。 | `dev/web-view/run.log`、`dev/web/web.json`、`all.log:1176,1186–1195` |
| AC-APP-009 | PASS | **可交互浏览器库**　D3 实图能切换两个数据点和明细，原生 QuickJS 仍拒绝直接使用 HTML 或浏览器文档。 | `dev-loop/04-chart-84-preview.png`、`dev/author/research.json`、`all.log:1064,2608–2613` |
| AC-APP-010 | PASS | **依赖隔离与复用**　并存的 CommonJS 和 ESM 多文件后端分别返回同一包的 1.0.0、2.0.0。移走离线包后可复用已装副本，重建后仍各自正确。 | `all.log:969–970,1177`、`package-check.log` |
| AC-APP-011 | PASS | **安装中断**　取消安装未发布残缺版本。中断下载会指出具体锁定包，重试会重建不完整缓存，已有可用版本仍保留。 | `all.log:971,973–974,1071`、`package/web/web.json` |
| AC-APP-012 | PASS | **无界面调用**　真实 Codex 经模型、项目技能和 Bot 分别执行。独立宿主测试核对审批、公开进度和当次结果，未返回无关历史和内部配置。 | `live/codex-group.log`、`all.log:1003–1004,1107,2614` |
| AC-APP-013 | PASS | **历史和工具分开**　本项目旧对话获准续发后只返回当次结果。拒读后再同意只得到选定公开记录。工具另行拒绝且没有执行，旧式文本任务仍禁用工具。 | `all.log:1005,1022,1102,1165–1171`、`live/codex-group.log` |
| AC-APP-014 | PASS | **连点与补读**　快速重复触发只执行一次，重新订阅能按游标补读审批和公开进度。确认回执缺失时只找回原运行，迟到更新不能覆盖终态。 | `all.log:1097,1101,1104,1297,1300,1304–1305,2662,2667,2670–2674` |
| AC-APP-015 | PASS | **真实核查与保存**　原生和 Web 分别实际调用 Codex 研究员两次。开窗不增发，同一会话追问。50 秒降到 34 秒为 32%，不能据此认定准确率提高。确认后仅原对象新增一条批注。 | `live/live-web/research.json`、`live/live-native/research.json`、`live/live-web/web-live-03-saved-preview.png`、`live/live-native/native-live-03-saved-preview.png` |
| AC-APP-016 | PASS | **变更选区**　换段后旧建议仍可读，显示目标变化并阻止采用。原段修订或批注改变时也不会被旧结果覆盖。 | `independent/research-web/web-04-stale-preview.png`、`all.log:2608,2612,2663` |
| AC-APP-017 | PASS | **原位转原窗口**　两种界面打开原对话时真实 Codex 均仍在生成，均仅 1 个请求。收起后完成并沿原线追问。停止、重试、步骤及采用由独立交互和集成测试覆盖。 | `live/live-web/research.json`、`live/live-native/research.json`、`independent/research-web/research.json`、`all.log:1098,1104–1106,2661–2667` |
| AC-APP-018 | PASS | **一次性结果转聊天**　取消预览不创建会话，确认连点只创建一条，只带预览结果。开窗失败可重试，转换没有再次调用模型。 | `all.log:1006,1023,1098,1103,2664`、`independent/research-native/research.json` |
| AC-APP-019 | PASS | **切换形态保留草稿**　第二数据点的草稿跨侧栏、行内、悬浮和原窗口保留。主题、370 px 宽度、操作、回调和输入焦点随配置恢复，没有自动发送。 | `independent/research-web/research.json`、`independent/research-native/research.json`、`all.log:1298,1300,1304,2666` |
| AC-APP-020 | PASS | **五种可视与无界面**　示例和 SDK 声明通过编译。两端均运行直接、侧栏、行内、悬浮和窗口五种呈现。群聊切换侧栏与窗口，单独的无界面群聊只呈现公开总结，刷新不重复发起。 | `all.log:977,2614`、`independent/research-web/research.json`、`independent/research-native/native-13-headless-group-preview.png` |
| AC-APP-021 | PASS | **离页后停止**　离开应用后宿主仍列出任务和停止操作。停止后返回显示已取消，原批注未变，后续工作不会执行，迟到回复不改终态。 | `independent/research-native/native-06-background-preview.png`、`independent/research-native/research.json`、`all.log:1097,1115,1173–1174,1183` |
| AC-APP-022 | PASS | **离页后完成**　原生和 Web 会话关闭后运行继续，重新进入可读绑定对象的状态和结果。重新挂载及恢复回执不会重发。 | `all.log:1023,1099,1106,1173–1174,1184–1185,2676` |
| AC-APP-023 | PASS | **重启和目标失效**　重建宿主运行记录后能辨认已完成项，失去执行方的运行标为中断。归档和失效目标拒绝续发，须显式重试，没有自动替换或重播。 | `all.log:1007,1023–1024,1099,1105–1106,2669` |
| AC-APP-024 | PASS | **作用域和撤权**　项目、目录和版本授权独立。替换目录、解绑及撤权后旧会话和任务结果不再开放，受管工作停止，私有笔记恢复。 | `all.log:1060–1061,1084–1091,1100,1115–1116,1178–1179`、`dev/linked/run.log`、`dev/development/window.json` |
| AC-APP-025 | PASS | **群聊自主选人**　真实主持从三位候选中选出 duration 与 evidence。公开分工、发言、不同意见及总结可见。集成测试确认仅本轮公开材料进入讨论。 | `live/codex-group.log`、`independent/research-native/research.json`、`all.log:1048` |
| AC-APP-026 | PASS | **选人无效**　名单外、重复、不足和授权后失效均阻止派发，不改为全员。拒绝或预检失败不会向候选人发出请求。 | `all.log:1049–1050,1054,1296` |
| AC-APP-027 | PASS | **点名追问**　两端由侧栏转至独立窗口后沿用原群聊，显选单个成员应答，未重启主持。真实 Codex 记录的点名对象为 duration。 | `independent/research-native/native-12-named-preview.png`、`live/codex-group.log`、`all.log:1051,1054,1295–1298` |
| AC-APP-028 | PASS | **部分结果与停止**　成员失败保留已有意见，结果标明不完整或停止原因。主持选择和发言都计入预算，主动停止或达到上限后不再分派新调用。 | `all.log:1052–1053,1055–1056` |
| AC-APP-029 | PASS | **多后端协作**　真实 Python 解析、Node 命令行转换及已运行的本机 HTTP 服务串联返回 32%。独立虚拟环境、锁定的 wheel、缺包诊断和分服务记录可辨。撤权后外接服务仍存活。 | `all.log:1108,1110–1115,1118–1120,1181` |
| AC-APP-030 | PASS | **服务恢复**　占用端口的外部程序未接收业务内容且没有被终止。受管服务首次启动异常退出（12）后可重试，健康检查通过才处理请求，释放后端口关闭。 | `all.log:1109,1114,1117–1119` |
| AC-APP-031 | PASS | **长任务并发和结果引用**　同一导出耗时 31,249 ms，结果 1,048,579 字节。短请求 1 ms 返回时导出仍运行。可观察进度，离页重挂后能按范围读取尾段，跨项目、过期和撤权后不可读。 | `all.log:1116,1177,1184–1185` |
| AC-APP-032 | PASS | **桌面与窄屏交互**　中英文、浅深色、双宽度、双表面及五形态共 160 例无失败。独立 Electron 两端核对滚动、切换焦点、普通聊天附件入口以及纯文字提示。设置和审批未被子视图覆盖。 | `matrix.log`、`controls.json`、`independent/research-web/web-08-dark-floating-preview.png`、`independent/research-native/native-10-ordinary-attachment-preview.png`、`package/web/web.json`、`all.log:1191–1195,1301–1306,2665` |
| AC-APP-033 | PASS | **旧入口与打包回归**　独立、开发、打包三次均直接调用旧指令，未指定会话模型，继承项目默认模型。每次仅 1 个会话、1 次合成请求，原生记录回读 1 问 1 答。工作台正文可见，切换、导入和弹层不残留遮挡。旧首页、读写、草稿、离页、回退和重开均有回归。 | `independent/command/command.json`、`dev/command/command.json`、`package/command/command.json`、`dev/compat/compat.json`、`package/compat/import-visibility.json`、`dev/full/window.json`、`package/full/window.json`、`package-check.log`、`all.log:1092–1096,1166–1171,1209–1210,1266` |
| AC-APP-034 | PASS | **运行证据分类**　提交、环境、独立执行、模拟回放、离线预检、真实 Codex、实际本机工具和未覆盖项分别留痕。各命令和定位见下文，未将其他 CLI 的预检计为模型实跑。 | `versions`、`independent/runs.tsv`、`dev/runs.tsv`、`package/runs.tsv`、`live/runs.tsv`、`providers.log`、`live/codex-group.log`、`dev-loop/exit.txt` |

## 复核重点及边界

- **旧指令和工作台。** 读取仓库原始指令模块，调用一次 `sendAgentCommand`，由原生 preload 和 Broker 处理。三份记录均为 `threadModelOverride=false`、`inheritedProjectModel=true`、`nativeTranscriptReadBack=true`。状态依次为 creating、running、succeeded。模型、目录和提示与预期一致。没有提前打开会话或额外设置模型。检查了工作台原生子视图正文截图 `dev/compat/02-static.png`，开发和打包环境均在直接导入后得到 `staleAfterImport=false`。指令的模型端使用合成 ACP。
- **界面。** 独立两端各 17 次合成调用、12 次预设审批和 11 组行为检查。46 张原图及 46 张预览文件均通过格式和完整性检查。人工抽看了纯文字追问、选区变化、后台停止、原生附件、点名和无界面群聊等关键帧。追问提示为“输入追问内容”，普通聊天保留附件入口。另核对连续开发的报错及两个点击结果、真实模型保存后画面、工作台切换和包内设置页。隐藏窗口验证 Chromium 内焦点、滚动和层级，系统前台切换、真实文件选择器和人手操作系统授权框未测。布局矩阵使用模拟 SDK。
- **模型和工具。** 真实模型证据只覆盖 Codex `gpt-5.6-luna`，界面 4 次和模型、技能、Bot、群聊组合 9 次，共 13 次。9 次对应的 token 数不含界面调用。Claude Code、DeepSeek Harness、Antigravity 只做离线预检。独立验收方未调用个人账号。Node、Python、命令行、本机 HTTP、离线 npm 与实际构建均有实跑。未让真实模型操作外部工具或真实资料。开发修正试验使用工作线程和测试通道，不能据此推断其他 CLI 的自主开发表现。
- **恢复和发行。** 恢复用例重建宿主注册表和运行记录，未强制中断操作系统。字体验证了打包、路径及字节，未检查具体字形。测试包未签名，未实测安装器、签名、公证、联网更新、其他平台或架构。后台日志有 Option+Space 语音快捷键注册失败提示，本次不含系统全局快捷键验证。
- **框架与额外检查。** `foundation-epsilon.txt` 和 `foundation-base.txt` 均为 FAIL，执行 `cmp foundation-epsilon.txt foundation-base.txt` 退出 0。两者同样缺少 electron-vite 依赖、对应 dev 脚本和配置、main/preload 热重载以及 ELECTRON_RENDERER_URL 加载方式。该检查不属于本次 34 项，不能据此宣称全仓通过。项目未提供通用 lint、test 脚本。类型检查日志记录 `npm run typecheck` 调用 tsc，Vite 构建有体积提示。单独阅读套件跳过的 4 项涉及 HCI 图谱及本地归档的阅读、发现和实体数据（`reader.log` 第 64、222、227、238 行），未读取私人资料。
