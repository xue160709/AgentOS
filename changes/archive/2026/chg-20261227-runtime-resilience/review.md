# 运行时代码审查

审查基线为 `eb208f5ea3a44b4475e02f3c2ff00e46de1aad1e`。变更在同一工作树内完成，没有新增提交。独立只读审查分别对同一批冻结差异运行两轮。首轮 68 个文件，SHA-256 为 `314de057e9cf6d55471f15d27ff288b350762efd3ac98150bdbbb825a23903e6`。复审 75 个文件，为 `f76da2a8d2915879bbf9b80a2f592035207870096c3e3517c77e4c1f4798e919`。末轮由主会话逐项复现、修复和回归，见[实现文件指纹](implementation.sha256)。文件行号按发现时对应快照记录，末轮以测试方法定位。两轴可能记录同一现象，不跨轴相加。

可复核差异使用 `git archive eb208f5 -- electron scripts src` 导出的 before 和实际工作树 after，在同一父目录执行 `git diff --no-index --binary before after`。排除与任务无关的换行转换，包含新增文件。更易复核的逐文件校验命令见[自检记录](checks.md)。

## Standards

依据为 `prd/chat-agent-runtime/technical.md` 的执行归属、同页讨论、单一聊天核心、存储恢复及调用链路，`design.md` 的接收者与状态展示要求，以及[运行不变量](design.md)。硬性项与工程判断分列。

### 首轮规范项

| 序 | 影响 | 发现位置和失效路径 | 依据 | 核对 |
|---|---|---|---|---|
| 1 | P1 | `electron/chat-broker-core.ts:161–176` 重开替换了路由对象，保存回调找不到原运行，终态丢失 | 单一聊天核心、DI-RT-1 | 同一路由移交运行和待答。重开时让保存成功和失败，均检查唯一终态。 |
| 2 | P1 | `electron/chat-broker-core.ts:445–473` 保存失败的暂存期间切代，原请求会再次被清理 | 事件路由、DI-RT-1 | 结算前核对当前运行和代次，旧回调不能撤掉新请求。 |
| 3 | P1 | `src/chat-workspace-persistence.ts:706–707` 归一化删掉阶段块标识，之后完成快照可能认错回答 | 从事件到历史、DI-RT-4 | 逐块保存、热读与重开覆盖 A、B、A 交错。 |
| 4 | P1 | `electron/agent-backends/cli-shared.ts:52` “缺少会话插件”也可能被当成“原对话不存在” | 调用链路、DI-RT-2 | 缩窄匹配，错误前提、账号异常和提交后失败不回放。 |
| 5 | P1 | `src/components/collaboration/GroupComposer.tsx:182` 改话题覆盖手选对象，可能扩大到全员 | 同页讨论、DI-RT-3 | 解析点名与改话题时保留手选，区分只问主持和未选择。 |
| 6 | P2 | `src/project-chat-reducer.ts:40,212` 同一块跨工具出现，最终正文重复 | 从事件到历史 | 终态按块核对，保留不同块的原次序。 |
| 7 | P2 | `src/chat-recovery.ts:26–42` 与 `electron/agent-backends/claude-code/adapter.ts:335–343` 丢失版本提示 | 输入框与会话能力 | 中英文区分更新、提前退出、登录和配置。 |

### 首轮工程判断

8. **P1**　`electron/agent-backends/codex/adapter.ts:220–242` 的子线程审批可能在轮次结束后继续。首修撤销等待，复审保留重开缺口，见下节。
9. **P1**　`src/components/bots/BotGroupDialog.tsx:93–119` 换名单仍可能沿用失联的线程。复审检查了代码，主会话随后用 Electron 确认旧记录不变，新群看不到前题。
10. **P2**　`electron/agent-backends/cli-process.ts:54–78` 的后代持管道情形会漏掉无换行的末帧。增加退出排空并检查末条响应。

Fowler 判断项另记两种维护风险。Primitive Obsession 体现在恢复提示依赖自由文本，集中到 `chat-recovery.ts` 并优先使用错误码，历史 CLI 文本仍需兼容。Data Clumps 体现在请求、路由、代次经常结伴出现，沿用强类型路由，另把编辑依据、子轮生命周期和待答状态收在各自模块。继续观察协议字段增长，不为单个适配器增加空接口。

### 复审与闭环

原十项中九项闭环，第八项当时只覆盖首次结束。复审按原顺序记录两条 P1。

1. **第八项延伸。** `electron/agent-backends/codex/child-turns.ts:10–15,27–39`、`timeline.ts:206–210`、`adapter.ts:236–242`。重新派发后，旧分片先于新轮开始，抢占审批。保留退休轮次集合，复用时只绑定明确的新轮开始。依据技术文档的子任务归属和审批终态。回归 `agent-backends-cli.test.mjs:948`。
2. **新增第十一项。** `src/components/collaboration/GroupComposer.tsx:218–221,364–378`、`ChatPage.tsx:3185–3192`。首页尚未选中线程时丢回执，重试又建了一条。依据同页讨论、`labels.ts:176` 的原样重试承诺。保留首次线程和请求，双击期间只创建一次。真实组件的 `renderHome` 场景在两种宽度复核。

## Spec

按 [product.md](product.md)、[初始任务](TODO.md)、[运行边界](design.md) 与聊天模块文档逐条核对。原始约束摘句与发现位置在同一行。

### 首轮缺口

| 序 | 影响 | 约束与代码 | 差异及处理结果 |
|---|---|---|---|
| 1 | P1 | DI-RT-4 “不能靠丢事件达成”，`src/chat-workspace-persistence.ts:706`、`project-chat-reducer.ts:212` | 最终块错位，修复后交错事件、持久化和重开一致。 |
| 2 | P1 | 走查表“原记录可查”，`electron/project-chat-broker.ts:789–824` | 预检期间另一窗口问完下一题，旧编辑覆盖新答。加入提交时的历史变化检查，详见复审第 1 条。 |
| 3 | P1 | 群聊“只请一位回答”“讨论关闭工具”，`electron/project-chat-broker.ts:815–824`、`src/chat-preflight.ts:11` | 群聊被当普通提问直接重发。主进程拒绝，编辑器只允许回草稿核对。 |
| 4 | P1 | T-3 “并发操作不互相覆盖”，`electron/runtime-chat-broker.ts:192–212` | 编辑重提跳过握手与提交资格。共用准备和入队核对，失败前后原问答不变。 |
| 5 | P1 | 走查表“重启无假运行”，`electron/runtime-chat-broker.ts:471`、`runtime-development-thread-store.ts` 的恢复路径 | 活跃任务消失或中断后持续假运行。任务进入快照，冷读清孤立状态。 |
| 6 | P2 | 走查表“不可用原因与未发送状态”，`src/chat-recovery.ts:26–42,53–74` | 版本和意外退出误导到登录。分别呈现原因和下一步。 |

### 复审延伸

1. **P1**　`Transcript.tsx:589`、`ChatPage.tsx:2110–2113`、`electron/project-chat-broker.ts:625,806`。走查表“不覆写既有内容”。延迟本地快照时，预检前就有了新问答。现将原文、消息数和尾 ID 带到主进程，普通项目和 Runtime 均在重写前校验。再测试显示用的历史子任务不会被当成新增记录。
2. **P1**　`ChatPage.tsx:2091–2095`、`src/group-intent.ts:141`、`GroupComposer.tsx:326–329`。模块 README 的“只请一位回答”。不同点名自动拼接时首行改变了收件人。现提供对照和主动替换，带文件先处理原稿，两个按钮均不发送。
3. **P1**　`GroupComposer.tsx:218–221,374`、`electron/collaboration/group-runtime.ts:94–97,131`。界面承诺“原样重试不会重复发起”。重新邀请后结束标记变化使请求换号。现重用完整待确认命令，动态结束标记不参与识别是否原样。
4. **P1**　`electron/runtime-chat-broker.ts:178,514`。走查表“重启无假运行”。早期分支沿用后续任务。现从分支移除无归属的任务和恢复句柄，原线程依旧有自己的任务。

独立复审未提出超出目标的产品扩展。主会话另外核对了与本次回归直接相关的两处既有测试冲突。前台插件响应上限以仓库已有实现为准并验证边界，导航样例文件改为与预置内容逐项比较。详见[自检与取舍](checks.md)。新增交互路径及兼容模式问题按 [IFR 记录](exploration.md) 单列，末轮包含写入长期无回执时的退出探针。末轮为开发自检。

**汇总**　Standards 共 11 项独立行为发现，最高 P1，另记两种维护风险。Spec 共 10 项发现，最高 P1。各轴发现均有修复或明确保留的兼容边界。
