---
change_id: chg-20260818-agent-command-channel
revision: 6
change_type: product
status: delivered
outcome: "Revision 6 工作台新手流程 P0 / P1 已完成实现与 V2 开发自检。未执行真实新手试用或独立版本验收。"
impl_commit: "uncommitted base f2bc9ffd9e6cc3974c5e219723d71262c1bbe35f + scoped diff sha256 a6e029be0ccb4191fe33b14e9e792ad9007f79496bc5853acc82b8b542806d2d"
confirmation_source: explicit_user_statement
aligned_at: 2026-12-24
verify_policy: none
---

# Product — chg-20260818-agent-command-channel

## Revision 6 · 工作台新手流程

2026-12-24 用户要求按同轮建议的 P0、P1 和新手验收标准设计开发。仅改本地工作台。继承 R5 的自动判断与已授权目录边界，更新添加、恢复、修改与后台反馈。保留历次证据及原验收档位。

完成定义：首次使用者不需要学习命令、端口、构建方式或复制日志，就能添加和打开本地项目、用 AI 修改、从一次故障中恢复，并在下次启动后找到原工作台。系统先做安全恢复，必要时才让用户选择目录或请求 AI。保留可看的旧版，区分更新失败与完全打不开。AI 使用原有模型和权限流程，不因后台出错自动发送信息。

不含 P2 的网址、拖放、自然语言接入与从零生成工作台。场景见 [R6 清单](TODO.md)，早期任务仍见 [tasks.md](tasks.md)。

本次交付只覆盖 WB-01 至 WB-06。共用目录的早期命令通道检查和正式验收仍按根 TODO 保留，未随本轮关闭或移动。上方版本记录绑定工作区差异，未创建 Git 提交。

> 容器迁移说明（2026-08-31）：本 change 建立早于 `product.md` 容器约定，产品事实与确认记录原生保存在 [`proposal.md`](proposal.md)（frontmatter + 已确认范围表）。本文件由 `product-spec` 从该来源同步建立，**不新增任何产品事实**；`exploration.md` 为 2026-08-31 追加的证据附录（§5 用户证据，全部 `agent_proposal`），不属于对齐草稿、不改变已确认范围。

## Product Delta（指针，不复制正文）

- Revision 3 已确认范围：`C-RDS-301`–`C-RDS-309`（Runtime 专用开发会话、双域独立、"用 AI 修改"/"结束修改"、last-good 收口）——见 [`proposal.md`](proposal.md) `confirmed_scope`。
- Revision 4 已确认范围：`C-RSM-401`–`C-RSM-407`（伺服模式四档探测、结论可见可覆盖、双段状态、浏览态不占执行资源）——见 [`proposal.md`](proposal.md) `confirmed_scope_r4` 与正文表格。
- Revision 5 已确认范围：`C-RSM-501`–`C-RSM-506`（入口统一走阶梯、源码更新自动重建与触发时机、工作台零按钮与菜单精简、预览自动呈现与失败说真话）——见 [`proposal.md`](proposal.md) `confirmed_scope_r5` 与 Revision 5 表格；证据见 [`exploration.md`](exploration.md) §4、§5.7、§5.8 与 [`Paintpoints.md`](Paintpoints.md)。
- 确认来源：2026-08-30 用户对话确认（`explicit_user_statement`，逐条记录于 proposal.md 表格与 [`tasks.md`](tasks.md) CONFIRM-* 条目）；Revision 5 为 2026-09-28 用户对话确认（`explicit_user_statement`）。

## 完成定义（Revision 5）

小白新建工作台打开任意可运行的本地网页项目（含 Next.js SSR）后，不需要点任何按钮就能看到页面；改了源码后，按 `C-RSM-503` 的时机再看就是新版本，失败时保留旧版并给出真实原因和一个恢复动作。工作台正常态与侧栏菜单不出现构建、重启、停止等机制操作。

## 非目标

- Revision 5：不限制服务端伺服的局域网可访问性（用户裁决为预期行为）；不新增让用户选择静态/服务端模式的开关；不引入文件实时监听。

见 [`proposal.md`](proposal.md) 各 Revision 的"非目标/冲突处置"节（含对 `ATDD-EDIT-206` 的显式放宽边界、v1 不实现并发写入安全合同）。

## 正式 Spec 与 Acceptance 指针

- 冻结设计与技术合同：[`design.md`](design.md)、[`technical.md`](technical.md)、[`protocol-v1.md`](protocol-v1.md)。
- 验收契约：本 change [`acceptance.md`](acceptance.md)（ATDD-RDS-3xx / ATDD-RSM-4xx）；正式模块 GWT 见 [`prd/local-app-runtime/acceptance.md`](../../../prd/local-app-runtime/acceptance.md)。
- 实施状态：`delivery: in_progress`，任务与验证记录见 [`tasks.md`](tasks.md) 与 [`work-orders/`](work-orders/)。

## 风险与未决

- 正式 GUI 验收未全量执行（开发检查 ≠ 正式 Acceptance，详见 proposal/tasks 各 SMOKE 条目）。
- 2026-08-31 用户视角评审（[`exploration.md`](exploration.md) §5）发现 F1–F11 体验缺口（均为 `agent_proposal` 候选），其中 F4/F5 与已确认合同（`C-RSM-404/405`、design.md opening 承诺）存在实现差距；是否纳入修复范围待用户决策。
- Revision 5 风险：服务端档重建期间页面可见但交互可能失效（停服构建）；大项目自动重建占用 CPU；`Q-R5-01 [ASSUMED]` 探测结论与覆盖入口移入「查看 Runtime」详情，可推翻。
