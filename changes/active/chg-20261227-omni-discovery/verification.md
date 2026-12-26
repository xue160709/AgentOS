# AgentOS 命令窗口与跨页导航验收

2026-12-27（北京时间） · macOS arm64 · Electron 30.5.1 · 修订 1 · project-verify 增量验收

[验收合同](ExampleMapping.md)的 AC-01 至 AC-08 **8 项通过，失败、跳过和阻塞各 0 项**。命令窗口现在能从其他页面进入已审核的目标、查询功能说明、保留搜索原词，并在页面内容或业务结果可核实后给出回执。全仓另有 2 项既有断言失败，见下文。

- [使用示例和复跑步骤](../../../scripts/omni/README.md) · [实现文件摘要](implementation.sha256) · [执行清单](TODO.md)
- 本机可查阅[逐条验收页](../../../test-results/omni04/final/review.html)、[独立配对报告](../../../test-results/omni04/independent/seventh/review.md)和[独立操作报告](../../../test-results/omni04/independent/seventh-operations/review.md)。原话、截图、快照、逐项来源和回执保存在 Git 忽略的 `test-results/omni04/`，没有打进应用。

## 用户能做到什么

| 方式 | 数量 | 范围 |
| --- | ---: | --- |
| 直达 | 20 | 首页、资料库、记忆、文档，7 个设置入口，全局和 6 类搜索，展开或收起侧栏 |
| 有条件 | 19 | 依赖项目、对话、控件、可用服务或版本。含 1 项仅开发构建可用的开发者设置 |
| 必须确认 | 4 | 归档对话、运行项目技能、切换模型、启用或停用 MCP 服务 |
| 仅提供说明 | 8 | 微信聊天、微信设置、项目设置、项目页面、最近对话、工作区工具、Bot 管理、新建群聊。需手动进入 |

51 项去重能力里，43 项取得本次模拟终稿回执及目标验证，其中生产界面 42 项。8 项只说明的入口在审计中保持 `untested`。这些数字描述当前公开目录，不代表应用中每个按钮都能由语音操作。

## 逐项结论

| 验收 | 结论与可复核结果 | 证据类型与本机记录 |
| --- | --- | --- |
| AC-01 | 通过。项目内的 [OmniUI Skill](../../../.agents/skills/omniui/SKILL.md) 和安装来源逐文件一致，入口 Git blob 为 `29758ca7bdcd42ce4c6ac6b977f4b806862fcabf`。Core、React 均锁定 0.4.0，Core 单份，移除旧 shadcn 包。5 个官方示例及 Bridge 检查通过。发布包未提供所需的完整目录读取接口，主进程随构建打入同版 Skill 的 `interface.mjs`。 | static、unit/integration · [锁定依赖](../../../test-results/omni04/final/locked-sdk.log)、[专项测试](../../../test-results/omni04/final/omni.tap) |
| AC-02 | 通过。本地开发、生产和 ASAR 目录同版。沿 `llms.txt` 读到 76 条声明、51 份详情，包内 78 个公开文件逐一比对一致。预检拒绝缺失、过期和越界文档，目录不授予执行权限。 | static、unit/integration · [构建](../../../test-results/omni04/final/build.log)、[打包校验](../../../test-results/omni04/final/package/package.log)、[包内读取](../../../test-results/omni04/final/package/asar-read.json) |
| AC-03 | 通过。主窗口从其他视图进入指定子页、资料库、记忆、文档、搜索和面板。核对选中状态、可见内容及激活次数，保留鼠标操作。生产版请求开发者页被拦截。 | e2e-test · [主组 79 条](../../../test-results/omni04/independent/coverage-1798306674882-regression.json)、[开发组](../../../test-results/omni04/independent/coverage-1798306674882-developer.json) |
| AC-04 | 通过。受限纠错只对未编辑的原始导航终稿生效。改稿后恢复原字、引用、否定、重复、听写、消息和搜索词均有保护。两种文件搜索说法只命中当前项目完整词文件，排除近似词和另一项目的同词文件。空查询、未闭合引号分开提示。 | unit/integration、e2e-test · [原词查询](../../../test-results/omni04/independent/coverage-1798306674882-panels/literal-search.png)、[临时文件实测](../../../test-results/omni04/independent/coverage-1798306674882-panels/file-search-result.png)、[提示](../../../test-results/omni04/independent/coverage-1798306674882-panels/search-guidance.png) |
| AC-05 | 通过。草稿未结算时停留原页，W02 和 W05 各按原防抖保存 1 次。换目标后返回不能复用旧指代。3 次确认卡和 1 次重名澄清取消后均无写入。另测 4 类确认，确认前无变更，批准后各生效 1 次，重复批准被拒绝。慢回复允许同目标计时文字刷新，更换目标则拒绝。 | e2e-test、unit/integration · [审批](../../../test-results/omni04/independent/coverage-1798306674882-decisions.json)、[独立慢回复](../../../test-results/omni04/independent/seventh-operations/slow/results.json) |
| AC-06 | 通过。修复页面插件 6 处语义缺口。112 个 TSX 文件中原生控件 706/706、自定义交互控件 153/153，检查稳定标识、敏感操作限制和原点击路径。 | static、unit/integration · [改造前](../../../test-results/omni04/baseline/controls.json)、[改造后](../../../test-results/omni04/final/controls.log) |
| AC-07 | 通过。原始来源基线 720，最终 735（721 个控件、14 条路由），另外审计 97 处包装组件。原始来源中 503 项排除、206 项禁止、19 项验证、7 项只说明。官方审计复算通过，43 项能力绑定有效，100 条终稿逐条与独立验收交叉核对。 | static、e2e-test · [审计摘要](../../../test-results/omni04/final/audit-coverage.json)、[独立审计](../../../test-results/omni04/independent/seventh-operations/operations-check.json) |
| AC-08 | 通过。拒绝凭据外发、改变搜索原词或范围的模型提议。17 条反例中 16 条本地拒绝，1 条本地解释，无误跳、写入或模型请求。原窗口 76 项和打包后 20 项全过。 | unit/integration、e2e-test · [窗口汇总](../../../test-results/omni04/final/window-checks.json)、[配对数据](../../../test-results/omni04/independent/seventh/all-comparison.json) |

[设计约束](design.md)对应关系为 DI-01 → AC-01、02、03、08，DI-02 → AC-04、05，DI-03 → AC-03、05、06、08，DI-04 → AC-02、07。

## 实测变化

独立测试使用同一套窗口夹具、相同的起点、终稿与计分规则。对照版是升级前含当时本地改动的 0.3.0 副本，基于 `af7c7c4`。保留了两轮独立首测 [59/61](../../../test-results/omni04/independent/first-review.md) 与 [17/18](../../../test-results/omni04/independent/second/review.md)。已揭示的句子此后只计入回归。修复了版本更新、全局搜索和记忆页的 3 条改述。

| 对照指标 | 0.3.0 | 0.4.0 |
| --- | ---: | ---: |
| 共同回放的 79 条用例符合预期 | 57 | 79 |
| 相同 32 条成功导航与查询中，目标出现前报成功 | 5 | 0 |
| 32 条的回执 P50 / P95 | 12 / 26 ms | 33 / 340 ms |
| 32 条的内容首次可见 P50 / P95 | 9 / 315 ms | 14 / 326 ms |
| 79 条的回执 P50 / P95 | 8 / 22 ms | 27 / 223 ms |
| 79 条触发的受控意图请求及提示总量 | 22 次，106,849 B | 1 次，1,173 B |

两组各预热一次打开设置，不计入评分。从主进程收到提交开始计时，不计录音、转写和用户确认。新版本等待内容或过渡完成再报告结果，侧栏过渡约 200 ms。单机单轮且后台负载未固定，不能推算在线耗时。

[相同输入的离线测量](../../../test-results/omni04/final/request-budget.json)保留 3 个候选和 7 个动作。上下文 1,458 → 1,181 字节，包含指令的提示 2,130 → 1,884 字节。预热 30 次、采样 200 次，投影 P50/P95 从 0.010/0.024 ms 变为 0.034/0.091 ms。按 Skill 默认逐 UTF-8 字节计预算，未接在线模型，未测模型 token 或费用。

## 版本和检查记录

`verify_commit` 为 `92a3f01c0ecd9fa0ec423771a4585266d0fbd14f`，是独立临时仓库的干净提交。[快照包](../../../test-results/omni04/final/verification.bundle)已用 Git 核验。工作仓库 HEAD 为 `ec67e44bb36ec5b4a87d026aa420da4d9ff8a6f2`，实现保留在未提交工作区。101 个实现、Skill、测试和构建文件在工作区与快照逐项比对相同。变更记录、根说明与 CI 流程另行检查，未在云端执行 CI。

公开目录版 `0ae89920f59defee`，私有审计版 `acef40293c19c438b2c907270f4b88a57386b33f063df0b3463aa31611e91723`。第六版的检索夹具缺少 IPC，已补接生产文件搜索并在第七版复验。两个版本主进程构建字节有差异，全部最终回执取自第七版，独立副本与第七版[构建摘要一致](../../../test-results/omni04/independent/seventh/artifact-proof.json)。

| 命令与环境 | 退出码和结果 |
| --- | --- |
| Node 22.22.2 · 空目录 `npm ci --ignore-scripts --no-audit --no-fund`、`npm ls`、`npm run typecheck`、Vite build、两个目录审计与复算 | 0。首次纯离线尝试缺少 npm 元数据，允许访问发布源后安装成功。两份 SDK 与工作区字节一致，干净安装构建的公开目录一致。已有 A2UI 同级依赖警告。 |
| `npm run typecheck`、`npm run test:omni`，Node 22.22.2 另跑相同文件集合 | 0。Node 26.8.1 和 Node 22 各 138/138，覆盖搜索、Bridge、确认、草稿、回执和 ASAR。 |
| `node .agents/skills/omniui/examples/check-*.mjs` 逐文件执行，`npm run audit:omni-controls -- --check` | 各 0。五个示例和控件清单一致性均通过。 |
| `npm run audit:` 下的 omni-rules、omni-answers、omni-manual-readiness、voice-command-bdd、voice-phrases | 各 0。8/8、3/3、9/9、50/50、540/540。9 项为手工检查准备度，540 条包含预期未实现的 35 条。 |
| `vite build`、`npm run verify:omni-catalog`、`node scripts/build-voice-dev-fixture.mjs`、`npm run verify:omni-coverage` | 各 0。生产界面 99 条、开发界面 1 条。独立复跑另留 16 次重复对照，不重复计分。键入补测 13 条单列。 |
| `node scripts/omni/audit.mjs` 先不带回执，再加 `--evidence test-results/omni04/independent/coverage-1798306674882.json`，分别再加 `--check` | 各 0，复算输出一致。独立验收也分别核对去重 100 条和含重复对照的 116 条。 |
| `AGENTOS_OMNI_BACKGROUND=1` 下运行 `electron scripts/verify-voice-window.cjs` 六组及包内三组 | 各 0。SDK 11、发声目标 10、项目对话 1、序列 8、默认 23、开发 23。包内读取生产渲染器和预加载，再测工作区 10、审批 5、面板 5。部分夹具保留预期的 `get-snapshot` 回退及故意拒绝提交日志。 |
| 原生帮助程序构建，隔离目录 `electron-builder --dir --mac --arm64 --publish never`，本机 Electron 与已安装原生依赖，跳过重建和应用签名 | 0。签名前校验公开目录、应用资源和两个原生可执行文件，ASAR 内可读说明，原始转写的「打开资料裤」可到资料库，编辑文字不纠错。构建保留大分块和既有词典重键警告。 |
| `node --test --test-concurrency=1 electron/*.test.mjs`（独立 HOME）、`git diff --check` | 全仓退出 1，1,369/1,371，跳过 0。差异检查退出 0。仓库没有通用 lint 或 test 脚本，执行了项目专项命令。 |

最终又从 ASAR 直接解出主进程、预加载、渲染器及公开目录，在 `dist` 和 `dist-electron` 下的 [224 个包内文件](../../../test-results/omni04/final/package/sealed-asar.json)与第七版冻结构建逐字节一致。其中已包含前述 78 个公开文件。

## 既有失败与验证边界

[全仓测试](../../../test-results/omni04/final/full-suite.tap)的两个失败也在未应用本次改造的 `ec67e44` [隔离副本](../../../test-results/omni04/final/baseline-limits.tap)复现。[后端测试](../../../electron/project-app-backend.test.mjs#L136)和[构建测试](../../../electron/project-app-build-v2.test.mjs#L125)期望前台超过 1 MiB 就拒绝，[已有实现](../../../electron/project-app/backend.ts#L72)允许 24 MiB。保留原限制和测试断言，后续由项目应用模块统一口径。

使用后台离屏窗口、独立 HOME、临时项目和模拟语音识别终稿。受控替身覆盖意图服务、外部应用及系统打开接口、技能运行和账户。真实业务读回限于这些条件。未录制音频、未测真实麦克风识别准确率或在线模型，未触发个人账户、真实消息及外部程序。未检查原生应用隐藏和重新激活、Windows、分发签名、公证、安装或发布。验收页在 1160 和 390 像素宽度下检查了筛选、检索、展开、截图及 123 个本地链接。
