# AgentOS 接入 OmniUI 0.3.0 · 独立正式验收

**2026-12-22 复验通过。** 10 项 P0 场景、5 项设计约束全部满足，失败、阻塞、取代和跳过均为 0。首轮未通过，修复后按相同的[场景](ExampleMapping.md)与[设计约束](design.md)全量重跑。

- 验收提交为 `be7edab98d7dc48d1f4fa85c4ecefecf1daa1f48`，父版本为 `5daef553240e787c61f8557819be3b93c73d8f1b`。提交仅用于临时副本固定版本。验收前后副本均干净，已逐一比对[29 份源码、配置及测试](evidence/product-hashes.txt)和[7 个构建入口](evidence/build-hashes.txt)。主工作区未提交。
- 运行环境为 macOS 27.0 26A428、arm64、Electron 30.5.1、Node 22.22.2、npm 10.9.7、Vite 5.4.21。每组用独立临时用户目录。真实窗口、预加载、渲染器、SDK 和本地文件测试运行在本机。测试适配器提供语音回调、模型返回、聊天接收端、项目和外部打开，不访问用户项目。
- [前置命令、自动化与审计摘要](evidence/checks.json)保留验收报告和合同的 SHA-256。[证据清单](evidence/SHA256SUMS)可在 evidence 目录执行 `shasum -a 256 -c SHA256SUMS` 验证。完整报告、逐次日志、截图和验收提交包保存在项目根目录的 test-results › omni-sdk › 验收提交编号下。首轮证据按首轮编号保留。

## 首轮失败及修复结果

首轮 `4e36ee383b32ff86d8b2eaf52f65127bd5180781` 的 72 项原有检查和 598 项自动化均通过。独立补测只改变同名服务的环境变量或 HTTP 请求头，本地命令和模型提议的旧确认都仍写入。AC-OMNI3-005、006 与 DI-OMNI3-003 失败，停止归档。对照[首轮实际写入](evidence/first-failure.json)和[复验结果](evidence/service-approvals.json)，两轮使用同一份[补测脚本](evidence/config-recheck/probe.cjs)。

| 确认卡出现后 | 本地规则 | 模型提议 |
| --- | --- | --- |
| 配置不变 | 成功，写入 1 次 | 成功，写入 1 次 |
| 改启动命令 | 拒绝，0 次 | 拒绝，0 次 |
| 改环境变量中的工作区 | 拒绝，0 次 | 拒绝，0 次 |
| 改 HTTP 请求头中的工作区 | 拒绝，0 次 | 拒绝，0 次 |

主进程按项目和服务配置生成版本。保存时复核版本，只合并目标开关，保留其他服务的新设置。真实临时文件测试还核对拒绝时文件内容不变、错项目、加载选项、工具策略、多目标和重复提交。环境变量和请求头不会出现在确认卡。

连续复跑另发现 macOS 恢复窗口后，两个可见窗口仍可能收到迟到的 hide。已区分可见状态、主动隐藏、最小化及应用隐藏。通过可见窗口注入迟到事件和真实测试应用隐藏、恢复两个方向验证。详见[复现过程](exploration.md)。

## 逐项证据

下表中的设计编号对应 DI-OMNI3-001 至 005，依次约束公开依赖、原始指向、可信确认、异步结果和宿主权限边界。

| 场景 | 约束 | 结果 | 核对内容与证据 |
| --- | --- | --- | --- |
| AC-OMNI3-001 | 001 | 通过 | [三处安装与官方锁记录](evidence/registry.log)一致。真实导入 React、Core、AI Bridge，检查同一 OperationLedger 和 [54 个 shadcn 注册项](evidence/public.log)。 |
| AC-OMNI3-002 | 002 | 通过 | [双窗录音](evidence/voice-origin.json)先等主窗应答。无中间稿也能收到终稿，编辑后重复回调不覆盖，点击才提交，旧凭据不能再用。 |
| AC-OMNI3-003 | 002 | 通过 | [后台重排](evidence/04-reorder-rejected.png)、切页、换对话、切焦点后拒绝旧提交，未交给模型或聊天。切项目旧指令无置顶，旧失焦、聚焦及跨页事件另有单元检查。 |
| AC-OMNI3-004 | 002、004 | 通过 | [来源及窗口生命周期](evidence/voice-origin.json)覆盖错误来源、清空、隐藏重开、实际应用隐藏与恢复、可见窗口收到迟到通知和主文档重载。主窗口原有听写和失败恢复见[生产流程](evidence/production.json)。 |
| AC-OMNI3-005 | 003、004 | 通过 | [选候选](evidence/02-choose.png)与[确认](evidence/03-confirm.png)分开。取消、过期、重放无写入。[项目对话](evidence/project-chat.json)只置顶及归档指定对话各一次。[旧服务批准被拒](evidence/model-headers-after.png)。 |
| AC-OMNI3-006 | 003 | 通过 | [切换模型](evidence/03b-model-confirm.png)展示项目、厂商和型号。[模型和技能改目标](evidence/model-skill-approvals.json)均拒绝旧批准。[SDK 样例](evidence/sdk.json)核对未列明字段、派生值变化与高风险确认。绑定身份及凭据未进入模型提议和确认卡。 |
| AC-OMNI3-007 | 004 | 通过 | [连续操作](evidence/sequence.json)让上一步失败应答晚于新步骤到达，旧回执未改写结果。超时后新请求可用，旧提议不能重放。结果未知时提示核对，不自动重发。 |
| AC-OMNI3-008 | 004、005 | 通过 | [SDK 隔离样例](evidence/sdk.json)先推成功再报错，旧版本和重复回执未改写成功。缺失字段版本、协作者改动再改回同值均不允许撤销，版本匹配的对照允许。 |
| AC-OMNI3-009 | 004、005 | 通过 | [批次和恢复](evidence/sdk.json)覆盖含确认项的混合批次、取消、离页、损坏记录和工作区隔离。已完成的第一项有回执，未完成项标为取消或拒绝，恢复不重发。宿主不开放批量语音和协作撤销。 |
| AC-OMNI3-010 | 001–004 | 通过 | [生产](evidence/production.json)、[开发](evidence/development.json)、[项目通道](evidence/project-chat.json)、[连续交互](evidence/sequence.json)及[语料差异](evidence/phrase-delta.json)核对聊天、原稿附件、搜索、任务卡、受控打开、授权、拒绝及重试。 |

## 命令、次数与复现

全局前置 22 步退出码均为 0，自动化 601/601。原生控件 259/259，自定义 52/52，规则 8/8，摘要 3/3，人工就绪静态检查 9/9，原始 BDD 50/50。按升级委托构建原生助手、开发和生产入口。独立副本中为本地运行时夹具离线生成忽略的锁文件，测试串行运行。

```sh
npm ci --registry=https://registry.npmjs.org --no-audit --no-fund
npm install --prefix test-fixtures/local-app-runtime --package-lock-only --offline --ignore-scripts --no-audit --no-fund
npm ls @xue160709/omni-ui-core @xue160709/omni-ui-react @xue160709/omni-ui-shadcn --all
npm run typecheck
node_modules/.bin/tsc --noEmit --strict --skipLibCheck --target es2022 --module esnext --moduleResolution bundler --jsx react-jsx scripts/omni-sdk-fixture.tsx
npm run build:speech-cli
codesign --verify --deep --strict 'native/speech-cli/build/AgentOS Speech Helper.app'
node_modules/.bin/vite build
node scripts/build-voice-dev-fixture.mjs
npm run audit:omni-controls
npm run audit:omni-rules
npm run audit:omni-answers
npm run audit:omni-manual-readiness
npm run audit:voice-command-bdd
npm run audit:voice-phrases
node --test --test-concurrency=1 --test-timeout=60000 electron/*.test.mjs
```

真实 Electron 用 `VOICE_TEST_OUTPUT="$E" node_modules/.bin/electron scripts/verify-voice-window.cjs` 加下列参数。每次把 E 设为单独的绝对输出目录。下列六组共 76 项，补测共 14 项，各次退出码为 0。

| 入口 | 参数或脚本 | 通过 |
| --- | --- | --- |
| 生产双窗口 | 无参数 | 23 |
| 开发双窗口 | `--dev-fixture` | 23 |
| 项目聊天 | `--project-chat` | 1 |
| 连续交互 | `--sequence` | 8 |
| 录音来源 | `--voice-origin` | 10 |
| SDK 隔离样例 | `--sdk` | 11 |
| 服务配置补测 | [脚本](evidence/config-recheck/probe.cjs)和[结果](evidence/config-recheck.json) | 8 |
| 模型和技能补测 | [脚本](evidence/target-explicit/probe.cjs)和[结果](evidence/target-explicit.json) | 6 |

复现两份补测时，把对应脚本复制为各自空白 E 目录中的 probe.cjs，从项目根目录执行 `VOICE_TEST_OUTPUT="$E" node_modules/.bin/electron "$E/probe.cjs"`。不要将输出写回归档。

另一次[探索性补测](evidence/ambiguous-input.json)退出 1。脚本以“试试处理一下那一条记录”期待打开页面级模型切换确认卡，应用因目标不明确提前拒绝，没有写入。该次不计通过。改用明确指名的说法，保留其余断言，得到上表最后一行。所用模型回复仍是受控输入。

## 语料与打包

- 以 0.2.0 基线的 50 句原始 BDD 和 490 句扩展口语逐项比较。540 句[分类和预期](evidence/voice-phrases.log)一致。267 句本地动作、46 句待确认、6 句待选择、58 句任务转交、35 句问答、93 句安全拒绝、35 句历史未支持。只有 15 条切换模型提示补充项目名。未支持清单和原句见[差异表](evidence/phrase-delta.json)。
- 在另一份相同提交的干净副本执行 `npm run build:local -- --dir`。关闭发布签名自动发现，清除公证及发布环境，脚本指定不发布。[打包检查](evidence/check-app.cjs)逐字节比对 [138 个构建文件](evidence/mac-contents.json)，确认三个 SDK、语音助手签名和权限说明齐全。直接读取 app.asar 中两个页面及预加载的[适配脚本](evidence/packaged-windows.cjs)复跑[生产双窗 23 项](evidence/packed-production.json)和[来源 10 项](evidence/packed-voice-origin.json)，与前面的重复覆盖分开计数。
- 已有 A2UI 对等依赖版本提示和 Vite 大分块警告仍在。部分 Electron 运行记录 GPU Helper 权限提示，渲染与截图正常。备用聊天通道测试有意缺省快照处理器，并注入拒绝检查。均未产生未处理的渲染器失败。

## 验收边界

没有用真实麦克风、系统权限弹窗、全局快捷键、在线账号或系统外部打开。没有启动或安装打包后的应用，也没有做分发签名或发布。SDK 的协作撤销、批量中断和持久恢复只在隔离样例中验证。后台焦点若无事件且在两次核对间回到同一控件，无法追溯中间移动。以上边界不改变原有人工项的状态。
