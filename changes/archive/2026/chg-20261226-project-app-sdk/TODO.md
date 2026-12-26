# 自定义应用交付清单

[联合任务](../../../../TODO.md#自定义界面联合-todo) · [场景](ExampleMapping.md) · [设计](design.md)

## 初始项

每项按原任务编号归属，先确定共用接口，再并行开发。版本、命令、结果、日期和逐项证据见[独立报告](verification.md)与[证据索引](evidence.md)。

### US-1 · 从业务描述生成可运行的界面

- [x] APP-01 · 新旧界面均能发现获准的能力 · covers: AC-APP-001 · preserves: DI-01

- [x] BUILD-01 · 从需求生成图表和后端 · covers: AC-APP-002 · preserves: DI-01

- [x] BUILD-01 · 保留手写指南 · covers: AC-APP-003 · preserves: DI-01

- [x] WEB-01 · 发布多文件项目 · covers: AC-APP-004 · preserves: DI-01

- [x] WEB-01 · 候选失败和回退 · covers: AC-APP-005 · preserves: DI-01

### US-2 · 看清依赖与权限再运行

- [x] APP-03 · 先看变化再决定 · covers: AC-APP-006 · preserves: DI-02

- [x] APP-03 · 分别审批额外行为 · covers: AC-APP-007 · preserves: DI-02

- [x] WEB-02 · Web 视图隔离 · covers: AC-APP-008 · preserves: DI-02

- [x] WEB-02 · 浏览器库可交互 · covers: AC-APP-009 · preserves: DI-02

- [x] WEB-03 · 两个版本互不干扰 · covers: AC-APP-010 · preserves: DI-02

- [x] WEB-03 · 中断依赖安装 · covers: AC-APP-011 · preserves: DI-02

### US-3 · 从选区获取一次可信答复

- [x] CHAT-01 · 无界面取得本轮结果 · covers: AC-APP-012 · preserves: DI-03

- [x] CHAT-01 · 已有对话和工具不捆绑 · covers: AC-APP-013 · preserves: DI-03

- [x] APP-02 · 连点、审批与事件补读 · covers: AC-APP-014 · preserves: DI-03

- [x] FIRST-01 · 从核查图表到原文批注 · covers: AC-APP-015 · preserves: DI-03

- [x] FIRST-01 · 选区变化时保留建议 · covers: AC-APP-016 · preserves: DI-03

### US-4 · 按场景切换聊天形态

- [x] CHAT-02 · 原位核查再打开原对话 · covers: AC-APP-017 · preserves: DI-04

- [x] CHAT-02 · 一次性结果转成聊天 · covers: AC-APP-018 · preserves: DI-04

- [x] UI-01 · 侧栏、批注和悬浮助手切换 · covers: AC-APP-019 · preserves: DI-04

- [x] BUILD-02 · 按意图选择六种使用方式 · covers: AC-APP-020 · preserves: DI-04

### US-5 · 离开页面也能管理任务

- [x] RUN-02 · 离页继续并能停止 · covers: AC-APP-021 · preserves: DI-05

- [x] APP-02 · 离页完成再返回 · covers: AC-APP-022 · preserves: DI-05

- [x] CHECK-01 · 重启与失效处理 · covers: AC-APP-023 · preserves: DI-05

- [x] CHECK-01 · 撤权与跨项目隔离 · covers: AC-APP-024 · preserves: DI-05

### US-6 · 让主 Agent 自主组织讨论

- [x] GROUP-01 · 获准集合内自主选人 · covers: AC-APP-025 · preserves: DI-06

- [x] GROUP-01 · 无效选择不扩大权限 · covers: AC-APP-026 · preserves: DI-06

- [x] GROUP-01 · 群聊跨视图点名追问 · covers: AC-APP-027 · preserves: DI-06

- [x] GROUP-01 · 成员失败或预算用尽 · covers: AC-APP-028 · preserves: DI-06

### US-7 · 使用本机后端处理长任务

- [x] RUN-01 · 多个后端共同工作 · covers: AC-APP-029 · preserves: DI-07

- [x] RUN-01 · 服务不可用时恢复 · covers: AC-APP-030 · preserves: DI-07

- [x] RUN-02 · 大文件与长任务 · covers: AC-APP-031 · preserves: DI-07

### US-8 · 升级后继续日常工作

- [x] CHECK-02 · 五种形态可读可操作 · covers: AC-APP-032 · preserves: DI-08

- [x] CHECK-02 · 原生功能与安装包兼容 · covers: AC-APP-033 · preserves: DI-08

- [x] CHECK-03 · 区分演示与真实运行 · covers: AC-APP-034 · preserves: DI-08

## 新发现

- AC-APP-005 · 审查发现空容器或启动异常可能误替换可用版。首屏现在核对布局和未捕获异常，开发回执区分候选、就绪与预览失败。
- AC-APP-014、015、017、023 · 跨窗只接收最近轮次，丢失回执复用原键。公开状态保留最近 64 步。重启后重试只接受与原记录匹配的输入，追问需重新输入。
- AC-APP-021、029、031、032 · 后台按选区区分同类任务，服务日志与结果能同时查看。长追问、失效收件人和仅文字入口都会保留草稿。

- AC-APP-032 · 纯文字追问不再提示附件与斜杠命令，普通聊天仍可访问附件。英文成员名单使用英文分隔符。
- AC-APP-033 · 修复从工作台导入应用时旧预览覆盖新页面的问题。取消导入时仍可回到同一个网页。原指令通道继承项目默认模型，失败的默认模型不会留下空指令线程。

## 开发自检

2026-12-26 · 在隔离副本与临时数据中自检。全量初检的 1 个旧结构断言已修正，保留原行为约束。定向跑通聊天、任务、示例和界面 156 项，运行环境集成 11 项，服务 13 项。独立审查提出的上述问题已处理。控件审计覆盖 697 个原生控件与 112 个自定义交互，未发现缺口。原生和 Web 桌面流程已用合成 CLI 初测。正式结果以本次冻结版本的独立验收为准。

## 正式验收

2026-12-26 · 修订 1 · 独立验收方复核 `c65fcf146010511bd70513a95b485b898c8eb4b3`。AC-APP-001 至 034 全部通过，0 失败、0 跳过。主回归 1,302 项通过。开发版 12 项、离线包 11 项、独立后台场景 3 项、空项目开发 1 项、真实模型界面 2 项，29 个桌面流程均退出 0。另有 160 组中英文布局检查。逐项结果与限制见[验收](verification.md)，早期失败及修正前后记录见[证据](evidence.md)。

根清单的 18 项已按对应用户故事完成。跨故事的 FIRST-01 由 AC-APP-002、009、015～017 覆盖，CHECK-01 由授权、后台、回退和服务相关场景共同覆盖。DI-01 至 DI-08 的映射保留在上方每个条目。额外框架检查沿用原有的 5 项差异，4 项需要私人资料的阅读检查未运行，均不属于这 34 条验收条件。
