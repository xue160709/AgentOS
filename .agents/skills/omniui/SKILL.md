---
name: omniui
description: 给已有 React 页面低改动接入 OmniUI SDK，或用 OmniUI AI Bridge 对接现有助手。适用于升级 OmniUI、排查语音误指、跨轮确认、异步回执和协作撤销。Use for OmniUI integration and migration in React.
---

# OmniUI Skill

从用户指定的一条真实操作开始，例如点选一行后说“把这个改到周五”。先在目标项目中找到列表渲染、稳定 ID、现有业务函数、权限检查和测试。用已有状态和写入函数，避免引入第二套业务状态。说明哪些绑定可以从代码确定，哪些风险、写入字段或权限仍需业务方决定。未确定的写入动作保持关闭。

## 选择接入方式

- 本地文本、语音或规则命令用 `@xue160709/omni-ui-react`。仅在需要跨轮补充、更正或恢复时评估 `useContinuousInteraction`。已有对话流程可保留。
- 已有助手需要获取当前可操作对象、提交结构化提议时，检查已安装包是否导出 `@xue160709/omni-ui-react/ai-bridge`。从这里单独导入 `useAiBridge`。先核对目标项目锁文件、包 exports 和类型声明。不要假设发布版本已包含工作树里的功能。
- 接入工作复用项目已有组件库和请求客户端。无需复制 Todo、安装 shadcn 或引入特定模型。只做审查时提供映射和缺口，保留工作树原状。

## 版本与升级

先查目标应用的依赖清单、锁文件、实际解析版本、导出入口和本地封装。区分 npm 成品、源码别名和仓库内复制的组件。升级时只调整项目已使用的包，按其依赖和 peer 范围匹配版本。0.3.0 的 React 精确依赖 Core 0.3.0，shadcn 要求 React SDK `^0.3.0`。保留现有包管理器和业务改动，不用源码别名掩盖安装失败。若项目保留旧版，按实际类型判断缺口，不直接使用新版字段。

## 最小改动

1. 复用现有 `MultimodalProvider` 或在页面外添加一个。在每个可操作对象上用 `MultimodalGroup` 标注稳定的界面 id、label、role 和 entity。排序、过滤和重渲染后仍应定位同一条记录。
2. 在 Provider 内用 `useInteractionActions` 注册动作。声明 attachTo、executeScope、risk、availableWhen 和 execute。仅对明确允许助手调用的动作开启 `modelCallable`。用 `paramsSchema` 白名单校验参数。由本地 `context.target.entity` 绑定真实记录，复用现有业务写入及服务端鉴权。
3. 使用 Bridge 时限定 `allowedActionIds`。按需开放 stateKeys。调用 `const turn = bridge.begin({ text })`，审查标签和用户输入的隐私后只向助手传递 `turn.context`。接收形如 `{"action":"todo.move","target":"todo.report","params":{"due":"周五"}}` 的提议并调用 `await turn.propose(proposal)`。模型凭据由应用管理，异常时调用 `bridge.cancel(turn.turnId)`。
4. 对 `needs_confirmation` 显示本地可信控件，展示目标、动作和关键参数。用展示时绑定的 pending.turnId 调用 bridge.confirm 或 bridge.cancel。确认方法不交给模型。对澄清请求收集新输入；等待远端结果时根据 requestId 核对回执，避免重复提交。

## 0.3.0 按场景核对

- **语音**　`useVoiceAdapter` 的自定义识别器应在每句发声时调用 `onSpeechStart?.()`，取消时隔离旧识别器。直接调用 `api.submitVoice` 或 `tasks.submit` 时，在发声开始保存 `api.getSnapshot().voiceRevision` 并随终稿传回。不能到终稿时才读取。正常停止允许最后一句，取消后不得写入。用切页、同页重排和重复终稿验证执行次数。
- **确认**　中高风险动作走本地规则也要确认。高风险连续任务用可信按钮或文字批准。允许语音确认的其他连续任务需匹配非空 `sessionId`。Bridge 校验新增的顶层字段只将可公开项按动作加入 `confirmationKeys`，把后果实际显示出来，如“改到周五并通知参会人”。业务绑定 ID 不放进摘要。改参、过期、切换权限后旧确认不得写入。
- **异步与撤销**　按账号和工作区隔离 `OperationLedger`。收到 `pending` 或 `unverified` 时按原请求核实，不重发。用“先推成功、后报网络错误”核对首条反馈、查询与业务状态。回执 `version` 只排序，`fieldVersion` 由本次写入返回。字段版本无法核实或已被他人更新时禁用该次撤销，即使值又变回相同。
- **跨窗口**　把每句输入和批准绑定到来源窗口、工作区和原请求。不同 Provider 的 `voiceRevision` 不能互相比对。窗口切换后不要用当前活跃窗口重新解析旧终稿。共享存储无法原子地锁定并发写入，仍需业务端幂等和预期版本检查。
- **批量与恢复**　需确认的动作单独提交。用 Provider 的 `onBatchReceipt` 核对部分完成、取消和拒绝项，不在新页重放旧反馈。启用持久化时测试坏记录与离页结算后重开。受控滑块要调用应用真实变更函数并读回，不能只改 ARIA 属性。

## 验收

用目标项目的测试和构建命令验证。覆盖原点击路径、指向正确行、缺少目标、参数非法、等待时换行、取消与重复确认。分别说明模型提议、SDK 回执、业务数据变化。报告改动文件、保留的原逻辑和未验证项。

在 OmniUI 源码仓库内用 `npm run test:desktop` 复跑桌面反例，按需对照 [docs/release.md](https://github.com/xue160709/omni-ui/blob/7b0d59b2f0f1c86ed4558e3c8ccd284b601d7309/docs/release.md)、[examples/react-vite-minimal/src/App.tsx](https://github.com/xue160709/omni-ui/blob/7b0d59b2f0f1c86ed4558e3c8ccd284b601d7309/examples/react-vite-minimal/src/App.tsx)、[examples/react-ai-bridge/src/App.tsx](https://github.com/xue160709/omni-ui/blob/7b0d59b2f0f1c86ed4558e3c8ccd284b601d7309/examples/react-ai-bridge/src/App.tsx) 和 [docs/guides/ai-bridge.zh-CN.md](https://github.com/xue160709/omni-ui/blob/7b0d59b2f0f1c86ed4558e3c8ccd284b601d7309/docs/guides/ai-bridge.zh-CN.md)。在外部项目中以实际安装版本为准。
