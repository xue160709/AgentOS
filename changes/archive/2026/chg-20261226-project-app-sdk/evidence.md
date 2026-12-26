# 自定义应用验收证据

[交付概览](view.html) · [34 条独立裁定](verification.md) · [示例映射](ExampleMapping.md) · [结构化结果](checks.json) · [源码指纹](implementation.sha256)

## 先试一遍

1. 下载[核查用时对比](evidence/duration-chart.zip)，解压后在「项目首页」点「导入本地应用」，选中第一层包含 `agentos.json` 的目录。前端用 d3-scale 4.0.3，后端用 d3-array 3.2.5。两边各有自己的 npm 锁文件。需要本人信任本机 Node 代码，首次准备需要可用的 npm 源或匹配缓存。这个例子不请求模型。
2. 点「优化前」核对 [60 + 60 秒](evidence/dev-loop/04-chart-120-preview.png)，点「优化后」核对 [40 + 44 秒](evidence/dev-loop/04-chart-84-preview.png)。降幅为 30%。一共核对了 12 份源文件及声明、锁文件。压缩包逐项对照了修复后实际用于构建的文件。正式验收后，还将同一个 ZIP 解压到新目录，在离线包中重新导入并点选两组数据，[结果一致](evidence/zip-import.json)。此补充检查单列。
3. 要试用模型、Bot 和群聊，按[论文工作台说明](../../../../examples/project-app-sdk/README.md)导入 Web 或原生版本。两版使用另一组合成数据。用时从 50 秒降到 34 秒，降幅为 32%。打开同一聊天追问，回到页面「采用结果」后仍需确认保存。

## 本次正式验证

2026-12-26 · 修订 1 · `c65fcf146010511bd70513a95b485b898c8eb4b3`。这是从用户工作区基线 `27a3f1f5d4c3c753d7c48050a2239e18011d5bdc` 加本轮改动创建的本地隔离验证提交。没有改写工作区的提交记录。交付指纹 SHA-256 为 `13550a9ab75434de4a4de3e6e5dec71c95a99b36cb5be10f049224a860b8eddb`。从仓库根目录可运行 `shasum -a 256 -c changes/archive/2026/chg-20261226-project-app-sdk/implementation.sha256`。用于复验的 Git bundle 保存在本机 `test-results/project-app-sdk/c65fcf1460/verification.bundle`，不提交 Git。

独立报告中的 `proof-epsilon/` 对应这里的 `evidence/`。文本日志保留为同名 `.txt`，布局总表见 [matrix/summary.json](evidence/matrix/summary.json)。单测摘录移除了无关调试输出，保留原行号。图像均来自隔离桌面或浏览器测试，操作系统的文件选择和批准动作预先指定。截图不含个人工作资料。

| 范围 | 实际动作和结论 | 证据 |
| --- | --- | --- |
| 开发助手 | 空项目从开发窗发出任务，独立 Codex 子代理经本地 ACP 测试通道编写应用。测试在首次构建前主动加入缺失样式导入。助手依据宿主的真实构建回执修正，第二次构建、点击、回读通过。此项没有测试外部开发 CLI 的自动改文件能力 | [两轮记录](evidence/dev-loop/loop.json) · [时序](evidence/dev-loop/run.txt) |
| 真实模型 | Web、原生各两次 Codex 纯文字请求。首次开窗时仍在生成，收起后继续，追问与保存均核对原对话、原文及调用次数。两次完整场景分别约 24.5 秒和 67.0 秒，含应用初始化、模型和 UI 操作，只代表这次实测 | [Web](evidence/live/live-web/research.json) · [原生](evidence/live/live-native/research.json) · [追问](evidence/live/live-native/native-live-02-followup-preview.png) · [确认保存](evidence/live/live-web/web-live-03-saved-preview.png) |
| 真实选人和讨论 | Codex gpt-5.6-luna 另有 9 次通过命令行发出的文本请求，含模型、技能、Bot、三选二、总结和点名。9 次合计 94,698 tokens。入选的是时长核算与证据复核，后续仅点名时长核算。与界面合计 13 次，仅统计最终快照 | [用量与名单](evidence/live/codex-group.txt) |
| 模拟与拒绝 | 独立验收以合成 ACP 驱动真实主进程、预加载、前端和持久化。Claude Code、DeepSeek Harness、Antigravity 与 Codex 均做零请求预检，不能据此推断四家都已实测在线模型或工具 | [四端预检](evidence/providers.txt) · [原生](evidence/independent/research-native/research.json) · [Web](evidence/independent/research-web/research.json) |
| 真实本机执行 | 实跑离线 npm、ESM 与 CommonJS 多文件 Node、Python 独立虚拟环境和带锁 wheel、CLI、本机回环 HTTP。导出 1,048,579 字节用时 31,249 毫秒，同场短调用 1 毫秒返回时仍在导出。未给真实模型开放工具 | [主回归 1,302 项](evidence/all.txt) · [并发时序](checks.json) |
| 后台桌面 | 开发版 12、未签名 macOS arm64 离线包 11、独立窗口流程 3、真实模型界面 2、助手试作 1，共 29 个流程退出 0。测试入口载入实际 ASAR、预加载与资源。没有安装、签名、公证或联网更新 | [开发](evidence/dev/runs.tsv) · [包内](evidence/package/runs.tsv) · [独立](evidence/independent/runs.tsv) · [真实对话](evidence/live/runs.tsv) · [试作](evidence/dev-loop/exit.txt) |
| 界面 | 五形态、两个渲染端、明暗与宽窄屏、中英文、两组宽度配置共 160 种组合，640 次按钮中心命中，4 组完整交互。独立截图另有停止和无界面群聊。控件审计 697/697 与 112/112 | [中文矩阵](evidence/matrix/results.json) · [英文矩阵](evidence/matrix/en/results.json) · [控件](evidence/controls.json) · [停止](evidence/independent/research-native/native-06-background-preview.png) · [只取结果](evidence/independent/research-native/native-13-headless-group-preview.png) |
| 构建与补充 | 类型检查、生产构建、包内编译与资源检查通过。补充阅读套件 306 通过，4 个依赖真实资料的选测跳过，与主套件部分重合，不合并计数。报告页 4 宽度、2 主题、7 项切换与键盘操作通过 | [类型](evidence/typecheck.txt) · [构建](evidence/build.txt) · [包内](evidence/package-check.txt) · [阅读](evidence/reader.txt) · [报告](evidence/report-ui.json) |

## 早期失败如何处理

- 第一轮 `867540c96e15a4ac9b0f08cc35ea61cc587b0274` 为 27 通过、6 待证、1 失败。纯文字输入框误提示可用附件与命令，已修正。[修正前](evidence/before/native-03-followup-preview.png) · [修正后](evidence/independent/research-native/native-03-followup-preview.png) · [普通聊天仍可用附件](evidence/independent/research-native/native-10-ordinary-attachment-preview.png)
- 第二轮 `02b22eb8f9070f3bc6b1d67ef03a5f5bf5a9b01e` 为 33 通过、1 失败。曾有隐藏视图截图中断与切后台中断，保留失败记录并补跑。旧指令通道在项目已指定模型时仍走停用的默认后端。原始调用在[开发版](evidence/before/command-dev.json)和[离线包](evidence/before/command-packaged.json)均失败，显式选模型才成功。
- 最终版本已由主进程读取项目默认，未手动指定线程模型。[开发版](evidence/dev/command/command.json)、[离线包](evidence/package/command/command.json)、[独立复验](evidence/independent/command/command.json)均一次完成，原生聊天回读 1 问 1 答。覆盖层也已修复。[工作台](evidence/dev/compat/02-static.png)在打开添加项目弹窗时隐藏，取消后回到原标签，导入项目后[旧预览保持隐藏](evidence/package/compat/import-visibility.json)。
- 单独的工程模板检查在[原始基线](evidence/foundation-base.txt)和[最终快照](evidence/foundation-epsilon.txt)都退出 1，输出完全一致。它要求 electron-vite 的依赖、命令、配置、热重载和开发 URL。本仓仍用 Vite 与 vite-plugin-electron，未做框架迁移。测试禁用了全局快捷键，不覆盖系统语音热键。

## 改动量与复验

与联合开发前的 `e441621` 比较，交付清单覆盖 117 个源码、测试、构建与示例文件，新增约 13,659 行、删去 323 行，含示例、依赖锁和自动化验证。按等效人工研发估算，原运行环境 15～26 人天，调用与后台 5～8 人天，五种呈现及追问 4～7 人天，群聊 3～5 人天，额外兼容与复验 2～4 人天，共约 **29～50 人天**。这个范围来自完成后的模块和测试规模，未把并行代理耗时换算成人工工时，也不含签名发行与多系统验证。

按受验仓库的生产构建运行 `npm run typecheck`、`node electron/omni-control-audit.mjs` 和 `node_modules/.bin/vite build`。完整测试范围和桌面逐项命令见[运行说明](commands.md)。模拟验收与模型计费入口分开。
