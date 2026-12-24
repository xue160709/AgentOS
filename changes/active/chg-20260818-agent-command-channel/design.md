# Agent 指令通道、独立项目 Chat 与 Runtime 开发会话｜产品设计规格

> Change：`chg-20260818-agent-command-channel` Revision 6
> 历史设计按版本保留，工作台查看体验以 R6 增量为准。
> 本文只冻结用户可观察行为；技术接口见 `technical.md`，网站协议见 `protocol-v1.md`，正式场景见 `acceptance.md`。

## Revision 6 · 打开、修改和恢复

沿用 AgentOS 桌面弹窗、侧栏和预览区。中文和英文共用状态，细节按需披露。交互示意见 [状态图](mockup-r6.html)。

```text
工作台 ＋ → 选择网页项目文件夹 / 打开已添加项
             ↓ 选错可原地重选 → 确认信任与打开
           准备页面 ── 离开 → 侧栏进度 → 就绪提醒 → 点击返回
             ↓
           页面 ← 成功更新 ← 用 AI 修改 → 结束修改
             ↓                  ↓
           无法打开          更新失败，保留可用页面
             └─ 重新定位 / 重试 / 让 AI 修复 → 专属对话
```

- DI-WB-1 · RuntimeOnboardingDialog 复用目录检查与主进程写入。先解释将运行本机代码与可能下载组件，技术细节折叠。取消不授权。换目录保持原工作台身份，确认后再切换。忙时防重复提交，关闭后焦点回来。
- DI-WB-2 · AppShell 统一启动请求。复用 LocalAppRuntimeManager 和 supervisor 的方式探测、端口重试、更新与上版回退。恢复时遵循已有信任和自动启动设置。有效页面无需重启，迟到结果不能覆盖新一代。视图加载失败优先重载视图。
- DI-WB-3 · RuntimeWorkspace 和侧栏共用快照。准备、使用、更新、需要处理四类反馈。页面可见时提示置于原生预览外。离开不打断准备，完成信号只属于该标签，返回消除。缺目录优先重选，原始日志仅在技术详情中。
- DI-WB-4 · 用 AI 修改和修复共用专属窗口、Chat 和现有审批。修复只传可枚举的故障摘要和尝试过的动作，按工作台和会话隔离，原始项目日志、路径和环境变量不拼进问题。保留已有草稿，重试不自动发送。用户确认后走正常对话提交。

### 新手看到的内容

| 场景 | 当前页面和主操作 | 仍需保留的边界 |
| --- | --- | --- |
| 没有普通项目 | 首次引导可直接打开本地网站，之后在工作台侧栏里找回 | 浏览不要求设置 AI。修改窗口需要配置时，主窗口可直接打开工具设置并返回 |
| 选错或移动了目录 | 重新选择文件夹，确认路径和授权后打开 | 确认前不执行。换位置保留工作台身份，取消不改原记录 |
| 准备中、已停止 | 点击工作台自动准备，已有可用页面就直接显示 | 不重复安装、生成、抢焦点或中断修改 |
| 只有网页加载失败 | 先自动重新载入一次，仍失败提供重试和 AI 排查 | 保留已启动的服务，子页面错误不能让整个网站消失 |
| 网站打不开 | 用一句话解释可能原因，提供“让 AI 修复”和“重试” | 诊断信息按需展开。修复请求可预览，可取消，用户发送后才新建修复对话 |
| 修改或更新 | 正常显示“用 AI 修改”，修改中显示“结束修改”，结束后刷新结果 | 静态更新保留上一版。需要重启的本地服务可能短暂不可用，支持回滚的服务更新失败后恢复原版本 |

选择保留熟悉的工作台布局，复用首次引导、文件夹弹窗、现有 Chat 与设置。把运行方式、原始输出与停止操作收进技术详情，可以减少选择，也保留人工排查入口。本轮沿用本地设计系统，没有引入外部交互模式。

## Revision 5 Planned Delta：工作台零认知查看与自动更新

来源：[`proposal.md`](proposal.md) Revision 5（`C-RSM-501`–`506`，2026-09-28 用户确认）；问题与证据见 [`exploration.md`](exploration.md) §4、§5.8，候选比较见 §6。本节取代 Revision 4 §3「产物新鲜度：不自动构建」与 §4 中卡片常驻「查看方式」控件的呈现位置；其余 Revision 4 规则不变。

### 1. 方案摘要

用户对工作台只有一个意图：**看到自己项目的最新页面**。系统负责三件事，用户不参与：

- **怎么看**：所有入口都走同一个四档判定（`C-RSM-501`），不再有入口自带「静态构建」的假设。
- **是不是最新**：在约定的检查点比较源码与产物，旧了就自己重建（`C-RSM-502/503`）。
- **出了问题怎么办**：只有出问题时才出现按钮，且说清原因（`C-RSM-504/506`）。

### 2. 新鲜度对象与规则

| 对象 | 含义 | 何时写 | 存在哪 |
| --- | --- | --- | --- |
| 源码指纹 | `fingerprintRuntimeSource(root)`：遍历源码的路径+大小+修改时间，忽略 `.git`、`node_modules`、`.next` 与静态输出目录 | 仅在构建**成功之后**计算（构建会改写 `tsconfig.tsbuildinfo`、`next-env.d.ts`，构建前算会永远判旧） | — |
| 静态产物记录 | last-good 产物 + 指纹（现有 `StaticArtifactStore` 指针的 `sourceFingerprint`） | 静态构建提交时（现状） | AgentOS userData |
| 服务端构建记录（新增） | `{ definitionId, canonicalRoot, buildId: .next/BUILD_ID 内容, sourceFingerprint, builtAt }` | AgentOS 触发的服务端构建成功后 | AgentOS userData，与依赖准备记录同一持久化方式 |

判定规则：

1. **静态档**：指纹 ≠ last-good 记录 → 过期（现状已算出 `stale`，本轮起改为自动重建而非提示）。
2. **服务端档**：有记录且 `buildId` 与磁盘 `.next/BUILD_ID` 一致 → 比指纹；记录缺失或 `buildId` 不一致（用户在终端自己构建过）→ 用「任一源码文件修改时间晚于 `.next/BUILD_ID`」判定，并在下次成功构建后建立记录。
3. **开发档（④ 或开发会话）**：不检查，dev 自带热更新。
4. 构建失败后记录「失败时的指纹」；源码未再变化前不自动重试，避免每个检查点都失败一次。
5. 同一 Runtime 同时最多一次构建（复用现有构建锁）；开发会话进行中不触发。

### 3. 检查点（`C-RSM-503`）

| 检查点 | 行为 | 现有入口 |
| --- | --- | --- |
| 应用重启后恢复工作台 | 恢复后检查；过期即后台重建。**取代 Revision 4「恢复不 spawn」**：恢复仍先直开 last-good，再在后台重建 | `startRuntime(cause: 'restore')` → `manager.start` |
| 关闭工作台后从列表重开 | 同上 | 新建工作台列表 → `startRuntime` |
| 重启运行时 | 与其它启动一致：先起可查看的旧版，再后台检查并更新（单一路径，实现于 `manager.start`） | `manager.restart` → `manager.start` |
| 点顶栏 ↻ | 先刷新页面；同时检查，过期则后台重建，完成后自动切换 | 现为 `reloadRuntimePreview`，需加一条「检查新鲜度」请求 |
| 「用 AI 修改」结束 | 不检查，直接按四档重建（服务端档也要重建并重启，现状只处理静态档） | edit-bridge `settle` |
| 切换页面 / 窗口聚焦 | **不检查** | — |

### 4. 重建流程

```mermaid
stateDiagram-v2
    [*] --> 查看中
    查看中 --> 检查: 检查点触发
    检查 --> 查看中: 最新 / 开发档 / 源码未变的失败记录
    检查 --> 静态重建: 静态档过期
    检查 --> 服务端更新: 服务端档过期
    静态重建 --> 查看中: 成功，提交新产物，预览无感切换
    静态重建 --> 更新失败: 失败，last-good 继续显示
    静态重建 --> 服务端更新: 构建成功但无静态产物（③→②）
    服务端更新 --> 查看中: 成功，新服务就绪，预览切到新页面
    服务端更新 --> 更新失败: 失败，回滚备份并以旧版重新启动
    更新失败 --> 检查: 用户点「重试」或源码再次变化
```

**服务端更新**（新增，按顺序）：

1. 标记快照「正在更新」；**保留当前预览页面不关闭**（已渲染的页面继续可见，交互可能暂时失效）。
2. 停止 `npm run start` 子进程（这次停止是更新的一部分，不发出「已停止」、不触发崩溃重试）。
3. 备份 `.next`（APFS 克隆优先，失败时普通复制；`.next/cache` 可不备份）。
4. `npm run build`。
5. 成功：删除备份，写服务端构建记录，按现有启动流程起 `npm run start`，就绪后新一代快照替换，预览切换到新页面。
6. 失败：用备份还原 `.next`，以旧版重新 `npm run start`；快照回到可查看，并带「更新失败」原因（`readableFailureReason`）。还原或旧版启动也失败时，才进入「启动失败」恢复条。
7. 取消（关闭工作台、应用退出）：终止构建，还原备份，不留下半成品 `.next`。

**首次打开（无任何产物）**：维持现有「构建一次再判定」；构建不出静态产物时落到服务端档（`C-RSM-501`），期间只显示进度占位，不出按钮。

### 5. 统一入口（`C-RSM-501`）

所有入口只向 Manager 表达意图，由 Manager 通过 `servedRuntimeDefinition` + 四档阶梯决定：

| 入口 | 现状 | 改为 |
| --- | --- | --- |
| 新建工作台 | `AppShell` 在 `build_required` 时另调 `buildRuntime` | 只调 `startRuntime`；首次构建与 ③→② 兜底都在 Manager 内完成 |
| `buildRuntime` IPC（侧栏/按钮/恢复条） | 强制 `mode: 'static'`，无兜底，先停服关预览 | `manager.refresh`：无可看页面→经阶梯启动（含首次构建与 ③→②）；有可看页面→强制更新到最新；不停服、不关预览。静态重建失败且目录已变为服务端档时改为伺服 |
| 重启运行时 / 恢复 / 重开 | 已走阶梯 | 增加 §3 新鲜度检查 |
| AI 修改结束 | 只处理静态档；服务端档会话结束后停留在 `npm run dev` | 会话保存能力新增 `server`：关闭后重新注册持久 Definition 并经阶梯重启（重启即新鲜度检查点，服务端档随之重建）；静态保存构建不出页面时改为经阶梯伺服；旧 edit-bridge 的服务端档走 `updateToLatest` |

### 6. 界面（`C-RSM-504/505/506`）

**工作台主区**

| 状态 | 主区 | 按钮 |
| --- | --- | --- |
| 首次准备（构建/依赖/启动） | 进度占位，一句「正在准备页面…」（首次构建可附「第一次打开需要一点时间」） | 无 |
| 查看中 | 只有页面 | 无（顶栏 ↻ 与「用 AI 修改」保持现状） |
| 正在更新 | 页面 + 顶部一枚轻提示「正在更新到最新代码…」 | 无 |
| 更新失败（旧版仍在） | 页面 + 顶部警示条「更新失败：<原因>」 | 「重试」、「查看日志」 |
| 启动失败（无可看页面） | 恢复条：「页面打不开：<原因>」 | 主按钮「重试」（走 §5 统一入口），次要「查看日志」 |
| 目录不可用 | 恢复条：「找不到项目文件夹」 | 「更换目录」 |

不再出现：「构建」「重新构建」「重启运行时」「启动运行时」作为主区按钮；「正在构建静态产物」「产物」等机制词。

**侧栏工作台 ⋯ 菜单**

- 正常：打开工作台 · 用 AI 修改 · 重命名工作台 · 关闭工作台。
- 异常（启动失败、更新失败、目录不可用）：在上面基础上追加分隔的「排查问题」组：重启运行时 · 停止运行时 · 查看 Runtime。
- 「关闭工作台」保持无确认（可从新建工作台列表一键重开，走查已证实）。

**查看 Runtime 详情**（`Q-R5-01 [ASSUMED]`）：承载探测结论（模式显示「已保存预览 / 保持运行」）与手动覆盖（已保存预览 / 保持运行 / 恢复自动判断），以及日志。`C-RSM-404` 的可见、可覆盖在此兑现；不再出现「开发模式」字样。

**实现注记**：Preview 是原生 WebContentsView，会盖住其范围内的 DOM，因此「正在更新」与「更新失败」都放在预览区上方的细条，而非浮在页面上。

### 7. 文案（新增/替换，中英同步）

| 键（候选） | 中文 |
| --- | --- |
| `runtime.servePreparing` | 正在准备页面… |
| `runtime.serveFirstBuildHint` | 第一次打开需要一点时间 |
| `runtime.serveUpdating` | 正在更新到最新代码… |
| `runtime.serveUpdateFailed` | 更新失败：{{reason}} |
| `runtime.serveOpenFailed` | 页面打不开：{{reason}} |
| `runtime.retry` | 重试 |
| `runtime.troubleshoot` | 排查问题 |

### 8. 能力复用图

| 能力 | 处理 | 代码证据 |
| --- | --- | --- |
| 源码指纹 | 直接复用，两档共用 | `electron/local-app-runtime/static.ts` `fingerprintRuntimeSource` |
| 静态过期判定 | 复用，结果从「提示」改为「触发重建」 | `supervisor.ts` `checkStaticStale` |
| 静态构建与原子提交、栅栏 | 直接复用 | `supervisor.ts` `runStaticBuild`、`StaticBuildFence` |
| ③→② 兜底 | 从 `manager.start` 提升为所有入口共用 | `manager.ts` `serveAsServer` |
| 构建锁/执行租约 | 复用；服务端更新以 build 租约持有 root | `manager.ts` `buildWithExecutionLease`、`leases.transitionToBuild` |
| 持久化记录 | 复用依赖准备记录的写法新增服务端构建记录 | `supervisor.ts` `preparationRecordPath` / `savePreparationRecord` |
| 失败原因 | 复用 R5-02 | `child-process.ts` `readableFailureReason` |
| 状态投影 | 工作台改用与项目首页相同的 `runtimeServeStatus`，退役 `RuntimeWorkspace` 旧 recovery 条文案表 | `runtime-event-state.ts` `runtimeServeStatus`；`RuntimeWorkspace.tsx` |
| 预览保持 | 复用 R5-01 的 `runtimePreviewReady`：更新期间快照仍判定可预览 | `runtime-event-state.ts` |

新增（职责确实不同）：服务端更新流程（停服—备份—构建—回滚），因为静态构建的「产物复制到 AgentOS 存储」模型不适用于必须原地运行的 `.next`。

### 9. Design Invariants

| ID | 必须保持 | 验证方式 |
| --- | --- | --- |
| `DI-RSM-501` | 伺服方式只有一个决定点（Manager + `servedRuntimeDefinition`）；任何入口不得自带 `mode: 'static'` 或直接构建 | 源码审计：`buildRuntime` IPC、新建流程、edit-bridge 不再写死 static；单测覆盖 SSR 目录各入口落 ② |
| `DI-RSM-502` | 两档新鲜度用同一个指纹函数，且指纹只在构建成功后记录 | 单测：构建前后改写生成文件不导致误判过期 |
| `DI-RSM-503` | 任何失败或取消都不丢可查看的旧版：静态 last-good 不动；服务端 `.next` 先备份、失败/取消必还原 | 单测：构建失败、构建中取消后 `.next` 与旧服务可用 |
| `DI-RSM-504` | 构建期间不关闭当前预览（快照保持 `running` + `buildStatus: building`）；构建结束后重启新服务的数秒内允许显示「启动中」占位，就绪后自动呈现 | 单测：更新中快照 `runtimePreviewReady` 为真；GUI 走查 |
| `DI-RSM-505` | 工作台的状态、文案与动作只来自一个投影 `runtimeWorkbenchState`（正常态无动作）；侧栏排障组与之共用 `runtimeNeedsTroubleshooting`。项目首页卡片保留 `runtimeServeStatus`（非目标：不动其已确认交互） | 单测覆盖投影；源码审计：`RuntimeWorkspace` 不含构建/重启/停止控件 |

### 10. 案例演算

- **MD-Reader 首次打开**：无产物 → ③ 构建 → 无静态页 → 记录服务端构建 → ② `next start` → 页面出现（R5-01）。全程只有进度占位。
- **在编辑器改标题后重开应用**：恢复 → 指纹变了 → 页面先显示旧版 + 「正在更新」→ 约几十秒后切到新标题。
- **改坏了代码点 ↻**：页面刷新 → 检查过期 → 服务端更新 → 构建失败 → 还原 `.next`、旧版重启 → 旧页面 + 「更新失败：<原因>」+「重试」。不改代码再点 ↻：源码未变，不重复失败。
- **端口被别的程序占用**：启动失败 → 恢复条「页面打不开：端口 3030 已被其他程序占用」+「重试」；侧栏菜单出现「排查问题」组。
- **用户在终端自己 `next build` 过**：`buildId` 与记录不一致 → 按修改时间判定；未变化则直接用。

### 11. 风险与未知

- 服务端更新期间页面可见但点击可能无响应（`.next` 被重建）；大项目构建耗时与 CPU 占用。
- `.next` 备份在非 APFS 卷上退化为完整复制，可能慢；`.next/cache` 不备份可接受。
- 恢复时自动重建改变了 Revision 4「恢复不 spawn」的性能假设：多个工作台同时过期会排队构建（串行），需在实现中确认不阻塞首屏。

## Revision 4 Planned Delta：Runtime 伺服模式探测

### 1. 方案摘要

用户对 Runtime 只有两种意图：**看**和**改**。Revision 4 让这两件事对应两种截然不同的运行方式，并且由系统自己判断"看"要怎么实现：

- **看**：优先用已经构建好的静态产物，直接以文件伺服，不启动任何进程。
- **改**：点"用 AI 修改"进入开发会话，这期间才跑 `npm run dev`；结束会话构建一次，回到"看"。

只有当一个目录确实构建不出静态产物时，"看"才退化为保持 `npm run dev` 运行，此时界面必须明说"这个页面需要保持运行才能查看"。

### 2. 探测阶梯（冻结）

| 档 | 判据 | 表现 | 用户看到 |
| --- | --- | --- | --- |
| ① 已有静态产物 | `out/`、`dist/`、`build/` 中存在 `index.html`（按此顺序取第一个命中） | 直接文件伺服，零进程 | 「已保存预览」 |
| ② 已有服务端产物 | 无静态产物，但存在 `.next/BUILD_ID` 且有 `start` 脚本 | 直接 `npm run start`，**不重新构建** | 「需要保持运行才能查看」 |
| ③ 可构建 | 无任何产物，但有 `build` 脚本 | 构建一次并重新探测：命中静态产物进入 ①；没有静态产物但有 `start` 脚本进入 ②；否则落到 ④ | 「正在生成预览」→ ① 或 ② |
| ④ 只能开发运行 | 上述都不成立而有 `dev` 脚本 | 保持 `npm run dev` 运行 | 「需要保持运行才能查看」 |
| — 不支持 | 既无产物也无可用脚本 | 不启动 | 「这个目录不是可运行的网页工程」 |

② 与 ④ 对用户是同一句话——都需要保持运行。区别只在系统内部：② 跑的是生产产物，无 watch、无按需编译、无 HMR，稳定且省资源；④ 是最后手段。系统永远优先选 ②。`.next/BUILD_ID` 是 Next.js 的固定标记文件；其它框架不猜服务端产物位置，先构建一次再判定。

`package.json` 的 `agentos` 声明块继续被解析：**存在即优先**，用于精确指定产物目录与入口文件。它不再是进入 ① / ② 的前提。

### 3. 产物新鲜度

已有产物不代表最新。探测命中 ① 时同时比较源码指纹与产物记录：源码更新则标记 `stale`，界面显示「预览可更新」并提供"更新预览"，但**不自动构建**，也不因为 stale 就退回 dev。用户改完源码想看新效果，正常路径是走开发会话。

### 4. 手动覆盖

卡片提供"查看方式"选择：**已保存预览** / **保持运行**。「保持运行」由系统在 ② 与 ④ 之间自行择优，用户不需要区分。

- 用户选「已保存预览」而当前没有产物：触发一次构建；构建不出静态产物则如实报告失败并回到原状态，不静默回退。
- 用户选「保持运行」：即使能静态化也保持 `npm run dev`，用于调试。
- 覆盖持久化在 Definition 上，之后的自动探测不推翻它；提供"恢复自动判断"。

### 5. 两个 Runtime 的关系

项目首页 Runtime 与工作台 Runtime 各自探测、各自构建、各自持有自己的产物副本。浏览态是文件伺服，不占用 root 执行资源，因此同一目录可以同时在两处查看——这是 Revision 3 里"卡片起不来"的根因消除方式。互斥只在两种情况发生：同一目录的 dev（开发会话或第 ③ 档）只能有一个；构建串行执行。互斥被触发时必须显示占用者的名称与归属，并提供"切换到正在修改的 Runtime"。

### 6. 卡片状态（修正 Revision 3 的删减）

Runtime 卡片头部同时呈现两段事实，不得互相取代：

- **Runtime 状态**：已保存预览 / 正在生成预览 / 需要保持运行 / 运行中 / 已停止 / 生成失败（保留上一版）
- **开发会话状态**：可以开始修改 / AI 正在修改 / 正在保存预览 / 修改已结束…

停止态必须提供启动入口；生成失败必须保留上一版产物并提供重试。

### 7. 用户语言

界面只出现「已保存预览」「需要保持运行才能查看」「更新预览」「用 AI 修改」「结束修改」。`npm run dev`、`npm run build`、`out/`、端口、HMR 只在高级详情与日志里出现。

## Revision 3 Planned Delta：Runtime 专用开发会话

本节在 Runtime 开发、Workspace Tab Chat 和 Project/Workspace Runtime 关系上优先于下方 Revision 2。未被本节点名的 Website Binding、Ticket、通用 Project Chat、安全与权限合同继续有效。

### 1. 方案摘要

普通用户只需要完成“查看页面 → 用 AI 修改 → 看效果 → 结束修改”四件事。系统内部仍可使用开发服务器和静态构建，但界面只表达“已保存预览、实时修改、正在保存、预览未更新”。

```text
项目 Runtime 卡片 / Workspace Runtime
              ↓ 一键开发
      Runtime 专用 Chat 窗口
              ↓ 多轮 AI 修改 + 主窗口实时预览
   关闭窗口 / 主窗口“结束修改”
              ↓
    无修改：直接退出实时开发
    成功修改：后台保存一次最新预览
    失败修改：保留上一版并允许继续修复
```

### 2. 核心原则

1. **按用户意图分对象，不按路径合并。** Project Runtime 属于项目，Workspace Runtime 属于工作台；路径相同只触发资源冲突检查。
2. **开发入口就是任务入口。** 用户不需要先切模式再找 Chat；一次动作同时打开正确的 Runtime Chat 并准备可编辑预览。
3. **窗口级会话，不是 Run 级模式。** 窗口打开期间允许连续多轮修改，最后统一收口，避免每轮 dev → build → dev。
4. **关闭是结束意图，不是强制取消。** 运行中的 AI 继续完成；系统记住 `exitRequested`，到安全终态后收口。
5. **源码结果与预览结果分开。** AI 修改成功不等于预览保存成功；build 失败保留源码、Diff 和 last-good。
6. **底层复用，界面分区。** Runtime 开发对话复用现有 Thread/Transcript/SDK/权限/Diff，但不与普通对话混成同一工作区。

### 3. 产品对象与关系

#### 3.1 RuntimeDefinition 与 Runtime Host

- Project Runtime：固定 `<project>/.agentos/`、`owner=project(projectId)`、`host=project-home`。
- Workspace Runtime：用户显式目录、`owner=workspace`、`host=workspace-tab`。
- 两个 Definition 即使 canonical root 相同也不互相跳转、不共享用户状态、不复用 Chat 身份。若一个已占用该目录的实时开发资源，另一个启动请求被阻止并显示“切换到正在修改的 Runtime”；第一版不静默复用底层进程。

#### 3.2 RuntimeDevelopmentSession

`RuntimeDevelopmentSession` 是每个 Runtime 产品作用域至多一个的 Main-owned 活跃开发周期。已初始化 Runtime 的作用域绑定 RuntimeDefinition；项目 `.agentos` 尚未创建时先使用稳定的 project-runtime slot，Definition 出现后原位绑定，不迁移窗口或对话。它不是持久任务历史；最低状态为：

```text
opening → live → exit_requested → saving → closed
              ↘ needs_attention  ↗    ↘ preview_update_failed
```

- `opening`：窗口已打开，系统并行准备实时预览；Composer 可先输入，不要求等待命令完成。
- `live`：窗口保持开发 lease，多轮 Run 共享同一开发周期；普通文件变化交给实时预览。
- `exit_requested`：用户已关闭窗口或在主窗口点击“结束修改”；新提交停止，已运行 Run 不被隐式取消。
- `needs_attention`：AI 等待权限/回答，或产生修改后失败/取消；主窗口显示原因和重新打开入口。
- `saving`：没有未终态 Run，且本会话存在成功修改；系统等待源码稳定后最多生成一次已保存预览。
- `closed`：实时开发资源释放；Project Runtime 回到 last-good，支持静态保存的 Workspace Runtime 回到其 last-good。
- `preview_update_failed`：保存失败但源码和 Diff 保留，主窗口继续显示上一版并提供继续修复。

会话以 `runtimeScopeId + developmentGeneration` 隔离，并在已初始化后携带 `runtimeDefinitionId`。结束/构建期间出现重新进入或新修改时提升 generation，旧回调不得切换预览或关闭新会话。

#### 3.3 Runtime 开发对话

- Runtime 开发对话是 durable Thread 的专用用途，绑定稳定 `runtimeScopeId` 与 Runtime owner scope；已初始化时同时绑定 `runtimeDefinitionId`。
- Project Runtime 对话可复用所属项目的权限、上下文和项目根 cwd，但 Runtime 写入范围固定为 `<project>/.agentos/`。
- Workspace Runtime 对话以显式 Runtime 目录为 cwd 和写入范围，不创建可见 Project、不切换 activeProjectId，也不把该目录再追加 `.agentos`。
- 开发窗口只列出当前 Runtime 的开发对话，支持继续最近一次和新建开发对话。
- Runtime 开发 Thread 不进入普通项目对话列表；用户从对应 Runtime 卡片/详情继续。全局搜索可以返回并明确标记 Runtime 开发结果，打开后仍进入对应专用窗口。
- 无论从专用窗口还是全局搜索进入，只有一个 durable Thread/Transcript 事实源。

### 4. 信息架构与页面职责

#### 4.1 项目首页

- Overview 中持续显示该项目的 Runtime 卡片/入口，至少表达当前预览是否可查看、是否正在开发或需要处理。
- 点击卡片或 Runtime 入口只在当前项目内打开项目 Runtime 详情，不激活、不创建也不导航到 Workspace Tab。
- Runtime 详情承载 Preview、状态与恢复动作；主操作固定为“用 AI 修改”，触发后打开该项目的 Runtime 专用 Chat。
- `.agentos` 未创建时，原“让 Agent 创建 Runtime”仍走同一专用窗口，并在创建成功后进入同一开发会话模型。

#### 4.2 Workspace Runtime

- Workspace Tab 的默认任务是快速查看用户显式选择目录的效果；主窗口保持 Preview 和浏览导航。
- “用 AI 修改”打开该 Workspace Runtime 的专用 Chat，不生成 synthetic Project，不改变用户当前选择的项目。
- Workspace Runtime 不探测或接管任意项目的 `.agentos`；用户恰好选择该目录也只形成独立 Workspace Runtime。

#### 4.3 Runtime 开发窗口

- 标题和头部明确显示 Runtime 名称与归属（项目或工作台），不提供项目切换。
- 复用完整 Composer、Transcript、模型、权限、提问、Diff、取消和回滚能力。
- 只显示紧凑开发状态与“查看预览/回到主窗口”；完整 Preview、日志和恢复控制留在主窗口。
- 关闭窗口提交结束意图。关闭动作本身不删除对话、草稿、源码或正在运行的任务。

### 5. 端到端流程与失败恢复

#### 5.1 进入开发

1. 用户从 Project Runtime 或 Workspace Runtime 点击开发入口。
2. Main 按入口权威解析 RuntimeDefinition 和 owner，不从 active project 或路径相似度猜测。
3. 若同一 canonical root 已被另一 Runtime 的实时开发会话占用，系统不启动第二实例，显示冲突来源与“切换到正在修改的 Runtime”；用户显式切换后聚焦现有入口，但两个 Definition 的身份和历史仍独立。
4. 无冲突时，系统创建或恢复该 Runtime 的 DevelopmentSession，打开/聚焦其唯一开发窗口，并准备实时预览。
5. 用户可以立即描述需求；实时预览尚未就绪时显示“正在准备可编辑预览”，不暴露 npm。

#### 5.2 连续修改

- DevelopmentSession 存续期间，Agent 每轮成功后更新主窗口实时效果，但不自动执行最终静态保存。
- 用户可在同一或新的 Runtime 开发对话继续修改；会话级状态聚合该 Runtime 下仍可能写入的 Run。
- 等待权限或回答时，开发窗口持有交互 owner；窗口已关闭则 Main 把提醒显示在 Runtime 卡片/主窗口，并提供重新打开。

#### 5.3 结束修改

- 开发窗口关闭与主窗口“结束修改”调用同一 Main command，并幂等设置 `exitRequested`。
- 没有任何成功修改：释放开发 lease，不构建，回到进入前的可用预览。
- 有未终态 Run：窗口可关闭，Run 在后台继续；主窗口显示“AI 正在完成修改”，到达终态后再决定保存或提示处理。
- 全部相关 Run 成功且存在修改：等待源码稳定，最多生成一次已保存预览；成功后原子切换并释放临时开发资源。
- 失败/取消且已修改：不自动保存半成品；保留源码、Diff 与 last-good，显示“修改未完成，预览未更新”，提供继续修改。
- 保存失败：关闭开发资源，显示上一份 last-good 与“修改已保留，预览未更新”，提供继续修复或重试保存。

#### 5.4 能力差异

- Project `.agentos` Runtime 的创建合同必须提供可保存预览；因此结束成功开发后应能回到静态 last-good。
- 支持静态保存的 Workspace Runtime 使用相同结束流程。
- Development-only Workspace Runtime 没有可生成的静态页面：结束的是 AI 开发会话，不强制停止其查看页面所需的受管服务，也不谎称“已保存预览已更新”；界面只说明该页面需要保持运行才能查看。
- 无可靠 dev 或静态声明时不猜命令，不进入虚假开发态。

### 6. 可见状态与动作

| 用户状态 | 主窗口主要反馈 | 主动作 |
| --- | --- | --- |
| 可查看 | 已保存预览/页面可用 | 用 AI 修改 |
| 正在准备 | 正在准备可编辑预览 | 查看状态；可关闭窗口请求退出 |
| AI 修改中 | AI 正在修改 · 实时效果更新中 | 查看开发窗口 / 结束修改 |
| 等待确认 | 需要你的确认 | 重新打开开发窗口 |
| 正在结束 | 正在保存最新预览 | 查看进度；重新进入会使旧保存失效 |
| 修改未完成 | 预览未更新，修改仍保留 | 继续修改 |
| 保存失败 | 修改已保留，继续显示上一版 | 继续修复 / 重试保存 |

`npm run dev`、`npm run build`、端口、ready、artifact、generation 只进入高级详情或日志。Header、Runtime 卡片、Preview placeholder、开发窗口与 Sidebar 必须消费同一个 Main snapshot，不能分别解释状态。

### 7. 已确认收口与 BUILDABLE Gate

- Runtime 开发对话不混入普通项目对话列表；全局搜索结果带 Runtime 身份并回到专用窗口。
- 同路径冲突采用“阻止第二实例 + 显式切换”，不共享身份、不静默复用实时进程。
- 主动作及稳定 accessible name 使用“用 AI 修改”，收口动作为“结束修改”。
- 产品分叉与 P0/P1 ATDD 已冻结；Workspace Runtime thread scope、同路径资源占用、window close/exitRequested、generation/build fence 与回滚合同已写入 `technical.md` 的 `T3.2`–`T3.12`。Revision 3 的 BUILDABLE Gate 已通过；实施仍须生成精确 work order，不能复用旧 M2/M3 任务单。

---

## Revision 2 已实现基线（未正式验收）

## 1. 产品目标

让已授权网站可以把一条完整修改任务安全地交给绑定的本地项目，并由 AgentOS 创建普通项目会话、运行 Claude Agent SDK、在独立项目 Chat 窗口中继续协作，同时把修改期实时预览和完成后已保存预览收敛为同一条用户旅程。

本功能不创建第二套会话、Transcript、SDK、权限或任务历史。网站入口、主窗口和独立窗口都使用现有项目与线程事实。

## 2. 冻结词汇

| 用户词汇 | 含义 | 禁止暴露的实现词汇 |
| --- | --- | --- |
| 实时预览 | Agent 修改期间由受管开发 Runtime 提供的页面 | dev server、port、readiness、HMR process |
| 已保存预览 | Main 管理的 last-good 静态 artifact | out、static scheme、artifact pointer |
| 更新预览 | 主动生成新的已保存预览 | npm run build、rebuild command |
| 网站连接 | 网站 Origin 与一个本地项目建立 Binding | credential、binding secret |
| 外部任务 | 网站经一次性 Ticket 发起的新普通会话 | envelope、idempotency record |

## 3. 产品对象

### 3.1 Website Binding

- 一个规范化 HTTPS Origin 最多绑定一个本地项目。
- 一个项目可以被多个不同 Origin 绑定。
- Binding 只决定网站可以向哪个项目新建任务，不保存或改变权限。
- 用户可以查看和撤销 Binding；撤销只阻止未来任务，不取消已经启动的会话。

### 3.2 Task Ticket

- Ticket 是网站后端保存的短期、一次性任务载荷。
- 每个有效 Ticket 至多创建一个普通项目线程。
- Ticket 不是 AgentOS 中新的任务历史对象；消费后以普通线程为唯一历史。

### 3.3 Project Chat Window

- 每个项目最多存在一个独立 Chat 窗口。
- 窗口固定项目，不提供项目切换。
- 它只是现有项目 Chatbot 的另一种视图，不拥有独立 Transcript、SDK session 或运行状态。
- 重复打开同一项目只聚焦或显示已有窗口。

### 3.4 Edit Session

- Edit Session 是 Main 内存态的项目修改周期，不持久化为用户任务。
- 同一项目的普通 Chat、网站任务和手动实时预览共享一个 RuntimeInstance。
- 同一项目多个会话可以并行；v1 不提供写入锁、冲突合并或 per-run worktree。

### 3.5 Workspace Tab backing Project（M3-01）

- 每个可编辑的 `WorkspaceTab` 必须 durable 绑定一个 Project；Tab 的 Chat 永远打开该 backing Project，绝不沿用上一次选择的 active Project。
- 在 Workspace Tab Runtime 页面，入口文案为“打开 `<Tab 标题>` Chat”；项目页面仍打开当前项目 Chat。
- 同一目录的多个 Workspace Tab 共享同一个 Project。旧 Tab 首次打开 Chat 时补写关联，重启后保持。
- Tab 关联错误、项目已删除或路径不匹配时，AgentOS 按 Tab Runtime 目录安全修复；存在多个同目录 Project 而无法唯一确定时显示明确错误，不猜测当前项目。

## 4. 首次连接旅程

```text
网站点击“连接 AgentOS”
  → agentos://v1/pair 唤醒 AgentOS
  → AgentOS 从该 Origin 的固定 HTTPS endpoint 获取配对信息
  → AgentOS 显示网站名称、Origin 与本地项目选择
  → 用户确认
  → AgentOS 保存 Binding 并向固定 endpoint 回传 accepted
```

### 4.1 配对对话框

必须显示：

- 网站展示名和规范化 Origin；Origin 不可编辑。
- 目标本地项目；只允许选择已存在的 AgentOS 项目。
- 明确说明网站之后可以直接为该项目创建新会话。
- 明确说明网站不能查看 Transcript、文件、权限请求或最终结果。
- `连接`、`取消`两个动作。

取消、关闭、按 Escape 都不得创建 Binding、线程或 Runtime。

- 配对对话框始终由主窗口承载；主窗口隐藏或最小化时先显示主窗口，再显示 modal，但不切换当前项目或页面。
- 同时到达多个配对请求时一次只显示一个，按到达顺序处理；每次显示和点击连接前都重新检查过期时间。过期项直接失败，不展示陈旧确认框。

### 4.2 Binding 冲突

- Origin 已绑定同一项目：视为幂等成功，不重复创建 Binding。
- Origin 已绑定另一项目：不允许直接覆盖；对话框只提供“取消”与“前往管理连接”。
- 项目不存在或路径丢失：不允许确认连接。

## 5. 外部任务旅程

```text
网站点击“修改”
  → agentos://v1/task 唤醒 AgentOS
  → 获取并验证一次性 Ticket
  → Binding 解析唯一项目
  → Main 持久化新普通线程
  → Main 提交 Claude Agent SDK Run
  → 向网站回传 accepted
  → 打开、显示或通知项目 Chat 窗口
```

### 5.1 网站回执

- v1 只返回 `accepted` 或 `rejected`。
- `accepted` 表示线程已持久化且 SDK submit 已返回 requestId，不表示 Agent 最终成功。
- 网站不接收 threadId、requestId、Transcript、Diff、权限、问题、进度或最终结果。
- 回执发送失败时，本地会话继续运行；相同幂等键重试不得创建第二个线程。

### 5.2 新任务打断规则

项目 Chat 窗口收到外部任务时：

```text
IF 当前 Composer 草稿为空
AND 当前窗口没有活跃 Run
AND 没有等待权限或回答
THEN 选择新线程并显示窗口
ELSE 保持当前线程、草稿和焦点，只增加“新任务”徽标
```

这里的草稿、活跃 Run 和 Pending Prompt 取“新外部任务进入 broker 之前”的窗口快照，不包含该任务自己刚创建的 Run。项目窗口尚不存在时等同 idle：创建窗口、选择新线程并显示。自动选择的任务立即记为已读；未自动选择的任务累计徽标。用户点击徽标时选择最新未读外部线程并清空本批未读计数；未读游标跨窗口关闭和应用重启保留。

主窗口永远不因外部任务自动切换项目、线程或页面。

## 6. 独立 Chat 窗口

### 6.1 内容范围

窗口复用：

- 项目线程列表与归档/置顶状态。
- Chat Transcript、thinking、工具、Diff、上下文压缩与运行耗时。
- Composer、模型选择、权限模式、附件、Slash Command 和 `@` 引用。
- 权限请求、AskUserQuestion、取消和文件回滚。

窗口不包含：

- 项目切换、全局 Docs、全局 Settings。
- Runtime Preview、日志、进程控制或构建详情。
- 网站 Binding 管理。

窗口标题固定为“`<项目名> · Chat · AgentOS`”。

窗口在创建时绑定唯一 `projectId`，生命周期内不可切换项目。顶部只提供该项目的历史对话选择，并以独立的“新建对话”动作进入项目内新对话草稿；“新对话”不得作为会被历史线程自动回退覆盖的下拉占位项。

### 6.2 视图状态

- 主窗口与项目 Chat 窗口分别保留自己的当前线程和 Composer 草稿。
- 项目窗口进入“新建对话”后，在首次提交成功创建 durable thread 前保持显式新建态；历史 snapshot 到达不能自动选择旧线程覆盖该状态。
- 新建态选择的模型是该新线程的草稿事实。首次提交必须把该 `modelPick` 交给 broker，与首条消息在同一 `submitRun` operation 中保存；UI 不得只更新模型标签而丢弃实际选择。
- 项目 Chat 窗口的当前线程、草稿和窗口 bounds 持久化，关闭并重新打开后恢复；应用重启后也恢复。
- 关闭项目 Chat 窗口只关闭视图和订阅，不取消 Run、不删除线程、不清空草稿。
- 项目被删除后窗口显示“项目已移除”，禁用提交并提供关闭窗口。
- 项目路径丢失时保留线程和草稿，禁用提交并提供在主窗口处理项目路径的入口。

### 6.3 同一线程运行规则

- 同一 thread 同时最多一个 active run。
- 第二个窗口提交正在运行的 thread 时显示“该会话正在另一窗口运行”，不取消旧 Run，也不创建新 requestId。
- 不同 thread 可以并行运行；同项目和跨项目都允许。

### 6.4 权限与提问焦点

- 一个 Pending Prompt 同时只有一个交互 Owner。
- 优先级：当前聚焦且显示该 thread 的窗口 → 可见的项目 Chat 窗口 → 可见主窗口。
- Owner 关闭后 Main 把交互权转移给下一个可用窗口。
- 非 Owner 只显示“请在另一窗口处理”，不渲染可提交的按钮。

## 7. 权限模式

- v1 保留现有“应用当前选择的权限模式”语义，不新增项目级权限设置。
- 权限模式由 Main 持久化并向所有 Chat 窗口广播；任一窗口修改后其它窗口显示相同值。
- 外部任务在 SDK submit 的线性化点读取一次当前值，本轮 Run 固定使用该值。
- Deep link、Ticket、Binding 和网站回执都不能携带、选择、回答或提升权限。
- Main 尚无已保存值时使用 `auto`。

## 8. 修改与预览旅程

### 8.1 进入实时预览

- 打开窗口、创建线程、纯解释、搜索或只读文件不会启动实时预览。
- 非 `plan` Run 是 potential write-capable run，但只有发生可靠写入意图或实际 Diff 后才建立 Edit Session。
- 对 `Edit`、`Write`、`NotebookEdit` 的写入意图在工具执行前获取 Agent edit lease。
- 其它工具只有在成功后产生可定位文件 Diff 时才登记 mutation；不解析 Bash 文本猜测写入。
- 静态项目有 dev script 时启动共享实时预览；没有 dev script 时显示“修改进行中，实时预览不可用”。

### 8.2 修改中

- 项目级状态显示“正在修改项目 · N 个会话”。
- 等待权限或问题时显示“等待你的确认”。
- HMR 处理普通页面变化；Main 不因每个文件变化重启进程。
- 两个 Runtime Host 共享 RuntimeInstance，但各自保留 PreviewSession、导航和焦点。
- 用户显式停止实时预览后设置 manual stop fence；Agent、watcher 或迟到事件不能自动拉起，直到用户明确恢复。

### 8.3 最终收口

自动收口只在同时满足以下条件时开始：

1. 本 editGeneration 至少有一次成功 Agent mutation。
2. 该项目所有 potential/write-capable Run 已终态。
3. 源码指纹连续 1,500ms 不变；最长等待 30,000ms。

静态项目：

- 所有相关 Run 成功后自动执行一次固定静态 build。
- build 成功后原子切换 last-good，再停止不再需要的临时 dev Runtime。
- build 失败保留旧页面，Agent 结果仍成功，显示“修改完成，但预览未更新”。

Development-only 项目：

- 不执行静态 build，继续使用共享实时预览。
- 不显示“已保存预览已更新”。

失败或取消：

- 没有 mutation：不污染本轮收口。
- 已有 mutation：不自动 build，显示“存在未完成修改，预览未更新”。
- 保留源码、Diff 和 last-good；提供继续修改、撤销或手动更新。

### 8.4 并发修改

- v1 不实现 MutationCoordinator、文件锁、写前版本校验、自动冲突合并或回滚。
- `Edit` 精确匹配失败由该 Agent 重读并自行重试。
- `Write` 全量覆盖导致的丢改动风险由项目版本控制和可见 Diff 兜底。
- 任一 potential/write-capable Run 未终态时不得宣布“预览已更新”。
- settle/build 期间出现新 potential Run 或新 mutation 时递增 editGeneration；旧结果不得切换 last-good。

## 9. Binding 管理

在 Settings 增加 category id=`website-bindings`、显示名“网站连接”的页面：

- 列出网站名称、Origin、项目名称、建立时间和状态。
- 支持聚焦项目、撤销连接。
- 不显示 credential。
- 撤销需二次确认；成功后该 Origin 的新任务全部 rejected。
- 已运行线程不删除、不取消、不改标题。

## 10. 无障碍与文案

- 配对、权限、提问和撤销确认使用 `role=dialog`，焦点陷阱完整，Escape 可关闭允许取消的对话框。
- 状态变化使用 `role=status` / `aria-live=polite`，不逐 token 播报。
- 错误使用 `role=alert` 并提供明确恢复动作。
- “更多”菜单使用 `aria-expanded` / `aria-controls`，关闭后焦点返回触发按钮。
- 状态含义不能只依赖颜色。

### 10.1 稳定可访问名称

以下 role/name 是验收 selector，不得因样式实现而改变：

| 元素 | role / accessible name |
| --- | --- |
| 配对对话框 | `dialog / 连接网站` |
| 配对项目选择 | `combobox / 目标项目` |
| 配对动作 | `button / 连接`、`button / 取消` |
| 撤销对话框 | `dialog / 撤销网站连接` |
| 独立窗口主区域 | `main / <项目名> 对话` |
| 新任务徽标 | `button / 新任务，<N> 条` |
| 同线程 busy | `status / 该会话正在另一窗口运行` |
| 项目已删除 | `alert / 项目已移除` |
| 路径丢失 | `alert / 项目路径不可用` |
| 修改阶段 | `status / 正在修改项目` |
| 预览更新失败 | `alert / 修改完成，但预览未更新` |

## 11. 明确非目标

- 网站获取 Agent 最终结果、进度、Transcript 或 Diff。
- 本地 HTTPS server、WebSocket 或浏览器扩展。
- 网站枚举或动态选择全部本地项目。
- 网站追加已有线程。
- 远程或跨设备 Agent。
- Chat 窗口内嵌 Runtime Preview。
- per-run worktree、自动 merge、MutationCoordinator 或生产级 OS Sandbox。
- Deep link 携带 prompt、项目路径、thread/session、凭据或权限。
