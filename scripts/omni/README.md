# AgentOS 的 OmniUI 目录与语音命令

命令窗口的「自动判断」或「命令」可以使用以下说法。选择「聊天」时，原文照常交给对话。

| 想做的事 | 示例 | 应看到的结果 |
| --- | --- | --- |
| 跨页导航 | 去资料库、打开网站连接设置、open memory | 打开目标视图，内容就绪后返回结果 |
| 了解功能 | 全局搜索支持哪些范围、微信设置有什么用 | 只读取本地公开说明，不查询个人数据或触发登录 |
| 搜索原文 | 在记忆里搜索「A/B  C++」、在消息里帮我搜索“周报预算” | 打开对应搜索范围，核对输入框中的完整原词 |
| 操作选区 | 选中对话后说「归档这个」 | 核对项目和标题，确认后才能执行。可以取消 |

页面编辑尚未保存时，先留在原页。未核实的操作不自动重发。微信聊天、微信设置、项目设置、项目页面、最近对话、工作区工具、Bot 管理、新建群聊仅提供说明，需手动进入。部分面板受工作区和运行版本限制。工具是否可见、是否允许执行，均由当前宿主决定。

## 构建与复核

在仓库根目录使用 Node 22+ 和锁文件安装的依赖。Vite 开发时生成 `.omni.local/`，构建时生成 `dist/llms.txt` 和 `dist/interface/`。桌面主进程从固定目录读取，命令窗无法指定文件路径。应用打包时，`afterPack` 在签名前比对 ASAR 中的公开目录。

```sh
npm run typecheck
npm run test:omni
npm run audit:omni-controls -- --check
npm run audit:omni-discovery
npm run audit:omni-discovery -- --check
npx --no-install vite build
npm run verify:omni-catalog
node .agents/skills/omniui/scripts/cli.mjs overview dist 设置
node scripts/build-voice-dev-fixture.mjs
npm run verify:omni-coverage
```

完整回放依次运行生产版双窗口、项目与对话、需确认的操作、面板和开发版专属入口。每次运行都会在 `test-results/omni04/independent/` 下另存一组 `coverage-<时间>` 文件。程序检查五组的源码与依赖摘要、构建产物、终稿、回执和业务效果，核对所有声明可操作的能力，再用官方 `audit --check` 复核。输入为模拟终稿。账户、系统应用启动、网页打开、外部技能执行与意图模型使用受控替身。

只回放第一组可使用以下命令。加上 `--regression` 可以同时重跑两批已公开的样本。首次独立验收可将另一方预先冻结的合成用例保存在 `test-results/omni04/independent/verify-cases.json`，冻结代码和评分脚本后再用 `--holdout` 单独运行。

```sh
npm run verify:omni-discovery -- --label=local
npm run audit:omni-discovery -- --evidence test-results/omni04/independent/local.json
npm run audit:omni-discovery -- --evidence test-results/omni04/independent/local.json --check
```

单独刷新公开目录可用 `npm run build:omni-catalog`。清单变动先检查源控件与原点击路径，再用 `npm run audit:omni-controls -- --write` 更新统计。静态声明数、去重能力数和有回执的语音直达数需分开看。

## 维护约定

- 在 [catalog-routes.mjs](../../src/multimodal/catalog-routes.mjs) 核准路径、别名、动作与参数。在 [catalog-data.mjs](catalog-data.mjs) 写可公开的说明和执行条件。标识、页面、可用性和权限由 [主进程](../../electron/omni-discovery.mjs) 与 [原执行器](../../src/multimodal/AgentOsMultimodal.tsx) 分别核对。
- 在 [audit-review.mjs](audit-review.mjs) 复核已知来源的事件和效果。清单、指纹、回执和待核条目保存在私有的 `test-results/omni04/`。版本变化时另存新目录，勿用旧回执证明新版本。
- 仅把审核过的短词对放入 [catalog-vocabulary.json](catalog-vocabulary.json)。可用 Skill 的 `suggest` 从本地脱敏配对生成候选。不要发布真实听写、账号、消息、路径或搜索词。仅对命令窗未编辑的原始录音终稿进行只读导航纠错，保留输入原文。
- 双窗口回归使用离屏 Electron、独立配置、模拟终稿和受控业务服务，不请求麦克风或在线模型。仅当第一轮未见题在代码冻结后揭示时，才能记作独立首测。重跑记作回归。对模型不可用、主动拒绝、需确认和实际业务写入分别判定。
- 其他窗口脚本可在 macOS 上以 `AGENTOS_OMNI_BACKGROUND=1` 运行普通窗口、`--voice-origin`、`--project-chat`、`--sequence`、`--sdk`、`--dev-fixture`。后两者需要先执行 `node scripts/build-voice-dev-fixture.mjs`。后台模式跳过原生应用隐藏与恢复，可通过 `VOICE_TEST_OUTPUT` 为各轮指定不同证据目录。
