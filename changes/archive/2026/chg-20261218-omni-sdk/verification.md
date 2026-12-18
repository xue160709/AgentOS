# OmniUI SDK 0.2.0 独立正式验收

2026 年 12 月 18 日，`chg-20261218-omni-sdk` 第 1 版。由独立验收会话按[既定场景](ExampleMapping.md)运行真实 Electron 窗口，主会话复核版本、命令、回执、写入对象和截图。10 项通过，失败、跳过、阻塞、被后续变更取代均为 0。四项[设计约束](design.md)均有对应证据。

## 版本与范围

- `verify_commit` 为 `9019e01bbbfc18b9284b6af7c624cae4fa7da954`，父版本为 `30c2d3715a2fc12d19ef0dbcf3a17fd82a945147`。固定在隔离分支 `codex/verify-omni-020`，未提交到用户的主分支。独立运行前后 Git 工作区均干净。本轮 27 个产品、测试与依赖文件逐项比对一致，包含 1 处删除。
- macOS arm64，Node 22.22.2、npm 10.9.7、Electron 30.5.1。使用官方依赖和真实编译的主窗口、命令窗口及预加载脚本。每次启动使用独立数据目录。
- 语音识别输入、模型返回、聊天接收端、系统打开与设置使用隔离样本。未调用真实用户账号、系统麦克风或外部服务。本轮不核销原有设备权限、系统快捷键、在线模型与实际启动应用或浏览器的人工项。
- 证据目录为项目根目录下的 `test-results/omni-sdk/9019e01bbbfc18b9284b6af7c624cae4fa7da954/`。其中 `preflight/` 保存全局命令及各次结果，`independent/` 保存独立报告、日志、41 张截图和各次运行的完整回执。`verify.bundle` 保存相对于父版本的验收提交。下列精简证据随本页归档。

## 逐项结果

| 场景 | 设计约束 | 结果 | 实际核对内容 | 证据 |
| --- | --- | --- | --- | --- |
| AC-OMNI-001 | DI-OMNI-001 | PASS | 干净安装的三包均锁定 0.2.0，React 与 shadcn 复用同一组依赖。核对官方 URL、完整性、公开导出和两个构建。 | 安装、导入、构建 |
| AC-OMNI-002 | DI-OMNI-002 | PASS | 先点击「早会」，把受控转写「归档当前对话」改为「这里有什么？」再提交。实际仅提交编辑稿，无模型请求或归档。原 540 句路由与预期一致。 | 生产、开发、连续操作 |
| AC-OMNI-003 | DI-OMNI-002、DI-OMNI-003 | PASS | 停留在「早会」时置顶另一条对话。请求中用临时编号，不附带草稿、附件、路径别名或凭据。核对主进程收到的目标与侧栏结果。 | 生产、项目对话 |
| AC-OMNI-004 | DI-OMNI-003 | PASS | 错误目标、未开放动作、缺失或非法置信度、非法参数、伪造确认与身份均被拒绝。没有再次请求或替换为当前对象。 | 生产、开发、单测 |
| AC-OMNI-005 | DI-OMNI-003、DI-OMNI-004 | PASS | 模型回复前切换对话、指定对象不存在或模型返回另一对象时均停止。原对象和新对象没有被误改。 | 生产、开发 |
| AC-OMNI-006 | DI-OMNI-003、DI-OMNI-004 | PASS | 本地重名和模型多候选均先选择再确认。取消不写入，确认只归档所选的非当前对话，选择后不重新请求模型。 | 生产、连续操作 |
| AC-OMNI-007 | DI-OMNI-004 | PASS | 服务配置变更、取消与过期均阻止写入。重放同一确认不会重复执行，确认的项目、服务和开关值与写入一致。 | 生产、连续操作、项目对话 |
| AC-OMNI-008 | DI-OMNI-003、DI-OMNI-004 | PASS | 核对置顶、重复置顶、拒绝、待核实的结果映射。模型返回非法内容后能用同一输入重试，原始错误未回显。 | 单测、生产、连续操作 |
| AC-OMNI-009 | DI-OMNI-004 | PASS | 覆盖隐藏窗口、决策过期、模型迟到和新决策期间重放旧确认。旧请求没有启动后续写入或覆盖新回执。 | 生产、开发、连续操作 |
| AC-OMNI-010 | DI-OMNI-002、DI-OMNI-003、DI-OMNI-004 | PASS | 生产与开发窗口均核对聊天与任务交接、设置摘要、搜索词、外部打开参数、拦截和主窗口草稿。另用 Project Chat 检查写入与侧栏更新。 | 生产、开发、项目对话 |

## 可复查材料

- [独立验收读回](evidence/readback.log) · [生产](evidence/production.json) · [开发](evidence/development.json) · [项目对话](evidence/project-chat.json) · [连续操作](evidence/sequence.json)
- [重名候选](evidence/02-choose.png) · [具体对象与归档后果](evidence/03-confirm.png) · [模型候选选定后的确认](evidence/04d-bridge-confirm.png)
- [公开入口与依赖完整性](evidence/exports.log) · [口语分类](evidence/voice-phrases.log) · [产品与合同校验摘要](evidence/product-hashes.txt)

## 命令与执行记录

下表记录成功执行的命令。干净安装输出记录了包数与依赖树，安装的单独退出码未写入日志。其余命令退出码均为 0。先在 macOS 下按官方锁文件安装。仓库的通用忽略规则还排除了一个无依赖的本地应用测试夹具的锁文件，完整测试前离线生成它。

| 操作 | 观察 |
| --- | --- |
| `npm ci`、`npm ls @xue160709/omni-ui-core @xue160709/omni-ui-react @xue160709/omni-ui-shadcn`、动态导入 React 的 `ai-bridge` | 安装 605 个包，三包官方 0.2.0，公开的 `useAiBridge` 可用。另与独立消费者的 npm 锁文件核对 SHA-512 |
| `npm run typecheck` | 类型检查通过 |
| `npm run audit:omni-controls`、`audit:omni-rules`、`audit:omni-answers`、`audit:omni-manual-readiness` | 259 个原生与 52 个自定义交互控件无静态缺口，规则 8/8，摘要 3/3，人工检查准备项 9/9。准备项不计为设备实测 |
| `npm run audit:voice-command-bdd`、`npm run audit:voice-phrases` | 路由 50/50。原始 50 句和扩展 490 句均符合预期，包括 35 句已知不支持的请求 |
| `npm install --prefix test-fixtures/local-app-runtime --package-lock-only --offline --ignore-scripts --no-audit --no-fund` | 夹具锁文件与原工作区逐字节相同 |
| `node --test --test-concurrency=1 --test-timeout=60000 electron/*.test.mjs` | 589/589，无失败、跳过、取消。桥接单测含未核实回执和拒绝分支 |
| `npm run build:speech-cli`、`node_modules/.bin/vite build`、`node scripts/build-voice-dev-fixture.mjs` | 语音助手、生产及开发构建通过。未生成安装包或发布 |
| `node_modules/.bin/electron scripts/verify-voice-window.cjs` | 生产 23 项通过 |
| 同一 Electron 命令加 `--dev-fixture`，另一次加 `--project-chat` | 开发 23 项通过。项目对话的 1 组检查核对置顶、无变化与确认后归档，主进程仅两次写入 |
| 独立[连续操作脚本](evidence/sequence.cjs) | 4 组通过。脚本先校验原夹具哈希，复用隔离环境与真实窗口，只在内存中设置额外操作 |

复验时将每组的 `VOICE_TEST_OUTPUT` 指向新的独立目录。补测脚本需复制到新的证据目录中，以下命令从项目根目录串行运行，不回写本次归档。

```sh
E=$(mktemp -d)
cp changes/archive/2026/chg-20261218-omni-sdk/evidence/sequence.cjs "$E/sequence.cjs"
VOICE_TEST_OUTPUT="$E/production" node_modules/.bin/electron scripts/verify-voice-window.cjs
VOICE_TEST_OUTPUT="$E/development" node_modules/.bin/electron scripts/verify-voice-window.cjs --dev-fixture
VOICE_TEST_OUTPUT="$E/project-chat" node_modules/.bin/electron scripts/verify-voice-window.cjs --project-chat
VOICE_TEST_OUTPUT="$E/sequence" node_modules/.bin/electron "$E/sequence.cjs"
```

## 环境与边界

- 实际超时门控使用同一实现，测试将等待缩短至 650 毫秒，补测为 850 毫秒。生产默认执行等待 40 秒、决策等待 30 秒由源码核对。Project Chat 使用隔离的 IPC 接收端。
- 生产与开发的回退测试有意模拟快照处理器缺失、转写出错和投递拒绝。生产版另记录一条 GPU Helper 沙箱警告，未发现渲染器错误。完整日志和逐项独立判断保存在证据目录的 `independent` 子目录，报告文件名为 `report.md`。

## 首次失败与归因

- 只替换 SDK 后，原口语回放 43 句偏离预期。上游复现了页面与实体约束同时生效导致的 41 句偏差，以及两句只读摘要问法。AgentOS 分开声明动作范围并缩小摘要匹配条件，保留原语料预期。双方还核对了具名句式的语序和完整标题，不需要 SDK 补丁。
- 干净副本首轮 588 项通过，1 项因上述夹具锁文件缺失失败。补齐后并发模式触发原有慢启动测试的信号时序问题，582 项通过、7 项取消。两次记录保存在 `preflight/before-fixture/`、`preflight/before-serial/`。串行完整重跑通过，未改该测试或降低断言。
- 默认 Node 26 环境首次安装未生成 Electron 二进制，正式验收使用 Node 22 干净安装。原有 A2UI 依赖的版本警告和 Vite 分包体积提示仍在。通用地基检查器预期 electron-vite，现有项目使用 vite-plugin-electron，按实际入口核对构建及双窗。
