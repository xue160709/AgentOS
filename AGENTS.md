# 运行时模型选择

当创建 Codex Thread 或委派 subagent 时，必须按下表显式设置 `model` 与 `thinking`，不得依赖平台默认值或继承父任务的模型。

准备创建 Codex Thread 前，必须完整读取 [`.agents/docs/threads.md`](.agents/docs/threads.md)，并遵守其中的能力、独立性、持续价值、Work Order、所有权与停止条件。

| 工作 | 模型 | 推理档位 |
| --- | --- | --- |
| 协调 Thread | `terra` | `medium`；跨模块裁决密集时使用 `high` |
| 大范围仓库读取、来源扫描或候选归纳 | `terra` | `medium` |
| 产品/业务方案、复杂规格或跨模块设计 | `terra` | `high` |
| 普通模块实现 | `terra` | `medium`；复杂状态机或高风险时使用 `high` |
| 独立代码审查、复杂状态机审查或安全审查 | `sol` 或 `terra` | `high` |
| 机械转换、格式检查或分类 | `luna` | `medium`；分类需要非平凡判断时使用 `high` |

上述表格同时适用于两种执行形式：

- 创建 Codex Thread 时，在创建请求中带上选定的值。
- 委派 subagent 时，在委派请求中带上选定的值。

用户明确指定的模型或推理档位优先。当前平台不支持所选组合时，使用最接近的受支持组合，并报告降级情况。

# 协作者画像

会话首次实质回复前，根目录存在 `COLLABORATOR.md` 就读取，按其中的知识等级、表达契约和已确认样例调整表达；规则见 [`.agents/docs/collaborator-profile.md`](.agents/docs/collaborator-profile.md)。文件缺失或未填写时用中性模式，不阻塞任务。画像只改怎么说，不改做什么、做到什么标准；原文不下发给 subagent。用户表达回复偏好时走 `update-collaborator-profile`。

# 新项目怎么开始

仓库没有 `prd/`、没有产品 change、也没有产品代码时，用户说「我有个想法」「从零做个 X」，走 `product-mvp`：切出第一版范围，生成设计系统与 mockup，补齐技术底座后签字，得到一份可以直接开发的首版 change；`prd/` 等它归档后由 `update-prd` 生成。已有产品基线时的新想法走 `product-discovery`。
