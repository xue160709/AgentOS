# Agent Runtime 联合审查与修复

2026-12-31 · 基于 `48ca620` · 开发自检

这次审查覆盖主进程的提交、停止、窗口分发和记录保存，以及 Claude Code、Codex、DeepSeek Harness、agy 的运行路径。重点是停止一轮会不会影响其他对话，重开后能否读到完整回答，以及旧操作会不会落到新一轮。

## 已复现并修复

P1 表示其他对话受阻、操作结果错误或正文不完整。P2 表示继续对话、状态提示或查看文件变更受到影响。

| 优先级 | 复现顺序与原现象 | 修复与复查位置 |
| --- | --- | --- |
| P1 | 项目和 Runtime 同时运行。停止一边，CLI 尚未退出时，另一边的完成回包也无法入账。 | [共享队列](../../electron/chat-broker-core.ts)内校验归属并发出停止，在队列外等进程清理。两个方向都在释放模拟进程前断言已取消和已完成。 |
| P1 | 提交成功后一个窗口恰好关闭。发送方收到失败，后面的窗口还可能漏掉通知。 | [项目窗口](../../electron/project-chat-ipc.ts)和 [Runtime 窗口](../../electron/runtime-chat-ipc.ts)分别隔离每个收件方的异常。通知投递失败不改变已提交的回执。 |
| P1 | 第一段回答读取线程失败，第二段成功。原记录缺少第一段，整轮仍显示成功。暂存失败后再读失败也会丢失已有内容。 | [事件处理](../../electron/chat-broker-core.ts)复用未写入的状态。仅对读取异常重试一次，持续无法读取时结束运行并清理待确认项，禁止将残缺记录标为成功。 |
| P1 | DeepSeek 子会话结束后复用同一个编号。旧确认仍可返回允许，还可能沿用上一轮的文件参数。缺少会话编号的请求也会进入主会话。 | [DSH 时间线](../../electron/agent-backends/deepseek-harness/timeline.ts)按会话撤回确认并清理工具参数，保留父会话的同编号操作。无归属的确认直接拒绝，合法请求可省略工具调用编号。 |
| P1 | agy 工具已经取消，仍可以回答先前的确认，迟到的同一工具请求还会再次弹出。 | [agy 适配器](../../electron/agent-backends/antigravity/adapter.ts)按工具跟踪并撤回待确认项，已结束的工具不再接受新确认。 |
| P1 | agy 先输出 A、再输出 B，A 的迟到分块覆盖 B 的最终结果。工具之后复用 A 时，正文还会被拼到旧说明中。 | 同一阶段的分块按来源归位，工具或思考后分配新块。最终回执标识实际答复，保留此前的过程说明。 |
| P1 | DeepSeek 一条回复含多段正文，前半段落入过程说明，后续引用只读到后半段。 | [DSH 适配器](../../electron/agent-backends/deepseek-harness/adapter.ts)将同一条消息的正文与最终块关联。分段之间夹有思考时也检查序列化、重开后的内容。 |
| P2 | 读取运行设置时点停止，仍会继续发起记忆查询或后续准备工作。 | [AgentRunner](../../electron/agent-runner.ts)在异步准备阶段之间检查取消信号，已经开始的读取可以结束，后续操作不再启动。 |
| P2 | 从历史中继续非 Claude 托管任务，只传会话编号，原 CLI 绑定丢失。 | [项目 Broker](../../electron/project-chat-broker.ts)把持久化的 `sessionBackendId` 与 `sessionId` 一起交给 Runner。 |
| P2 | Codex 同一轮依次报告 A、A+B、B、空。原实现重复累加，撤回后仍显示旧文件。 | [Codex 适配器](../../electron/agent-backends/codex/adapter.ts)标识整轮快照。[记录归并](../../src/project-chat-reducer.ts)支持替换和清空，其他工具的增量仍累加。首次空快照不会触发纯文本对话的文件操作提示。 |
| P2 | 文件有多个修改位置时，预览统一从第 1 行开始，末尾空格也可能消失。 | [差异解析](../../electron/agent-backends/cli-shared.ts)保留原始分段、行号和空格。单文件最多展示 800 行，保留全量增删计数，[界面](../../src/components/chat/Transcript.tsx)提示截断。 |
| P2 | 压缩过程中取消或报错，重开历史仍显示压缩中。 | [记录归并](../../src/project-chat-reducer.ts)将未收到完成回执的压缩标为出错并记录耗时，保留之前已完成的压缩。 |

## Carbon 的复核与取舍

通过 agy CLI 调用 Gemini 4 Carbon。High 在限时内没有返回可用报告，改用 Low 分两次只读审查修复前的适配器和主进程代码。每条意见都对照完整调用点和故障用例确认。

- 复现了串行队列阻塞、读取失败丢分块、agy 分段、DeepSeek 分段和过期确认。另从本机 DSH `0.2.2-rc.5` 的 `ApprovalRequestParams` 和 JSON-RPC 服务实现确认，`sessionId` 必填，`callId` 可选。
- Codex 本机 `app-server generate-ts` 生成的 `TurnDiffUpdatedNotification` 将事件定义为当前整轮的累计差异。按快照替换仅用于该类事件。
- 没有采纳两条证据不足的推测。文本任务由 `finishProjectText` 的 `finally` 清理，路由撤销另有清理分支。项目文件回滚的读、执行、写在同一个 `core.enqueue` 内，没有复现另一个排队操作插入并被覆盖。
- 使用本次修复后的适配器实际启动 `agy acp`，让 Carbon Low 复查两个文本交错用例。收到 4 个正文分块、1 个成功终态。最终正文、序列化重开结果和项目窗口数据一致，退出后存活的 JSON-RPC 客户端为 0。

## 验证范围

使用隔离工作目录和测试数据。真实线上模型调用仅限用户指定的 agy Carbon。其他 CLI 通过本地可控子进程、标准输入输出协议和历史记录测试覆盖。Electron 自检使用真实渲染组件和模拟桌面接口。未改动真实项目数据或模型配置，未代签独立正式验收。

### 停止后的连续操作

把真实的 `AgentRunner`、`ChatWorkspaceCoordinator`、`ChatBrokerCore` 与 DSH 适配器接在一起，用临时子进程发送可控的协议帧。让项目线程 A 输出部分正文后停止，暂不放行清理，同时再发 A 和 Runtime 线程 B。观察到首次 A 取消并保留正文，B 在 A 的清理结束前成功，随后第二次 A 才启动并完成。没有未知请求，退出时存活的 JSON-RPC 客户端为 0。

### 验证结果

- 基于 `48ca620` 单独应用本次修复，类型检查通过，30 个测试文件共 **515/515 通过**，失败、取消、跳过均为 0。
- 含并行开发改动的当前工作区通过类型检查和 26 项定向回归。这些用例与隔离回归有重叠，不合并计数。
- Electron 在 375px 和 1000px 两种宽度通过 18 组检查。分别覆盖主窗口、项目窗口、Runtime 窗口的停止、重试、切换和部分回复保留，并检查文件行号、重复快照、截断提示和撤回清空。
- 高负载期间，两条 Claude 测试和一条 DSH 测试触发原有超时。Claude 用例在原版和修复版单独复查都通过，DSH 在单独复查和后续合并回归都通过。隔离目录首次漏带内置 `a2ui-project-home-panel` 后补入同版本资源，命令发现测试恢复。没有放宽超时或跳过断言。

### 复查入口

使用 Node.js 26.8.1，在项目根目录用 zsh 执行。子进程测试使用可控的本地程序，Electron 自检使用临时配置并阻断网络。

```sh
npm run typecheck
node --test --test-concurrency=1 \
  electron/{agent-backend-routing,agent-backends-cli,agent-command-channel,agentos-external-task}.test.mjs \
  electron/{chat-broker-core,chat-run,chat-timeline,chat-workspace-coordinator,chat-workspace-store}.test.mjs \
  electron/{claude-agent-runner-executable,claude-agent-runner-mcp,claude-agent-runner-web-search}.test.mjs \
  electron/{claude-cli-message-router,claude-chat-event-multiplexer,collaboration,project-app-chat}.test.mjs \
  electron/{project-chat-broker,project-chat-ipc,project-chat-composition,project-chat-contract}.test.mjs \
  electron/{project-chat-runtime-services,project-chat-renderer,project-chat-presence}.test.mjs \
  electron/{runtime-chat-broker,runtime-chat-ipc,runtime-edit-coordinator,runtime-edit-integration}.test.mjs \
  electron/{runtime-development-coordinator,shutdown,thread-chat-state-store}.test.mjs
node scripts/verify-harness-chat.mjs
```
