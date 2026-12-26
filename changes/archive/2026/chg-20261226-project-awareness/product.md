---
change_id: chg-20261226-project-awareness
revision: 1
change_type: product
status: delivered
impl_commit: "8ffb04d + files.sha256 4de4d50155ccaa5f"
confirmation_source: explicit_user_statement
aligned_at: 2026-12-26T15:34:03Z
verify_policy: none
---

# 项目认知与对话检索
在主窗口普通项目聊天里，Agent 自动知道当前项目清单，能按需查找其他项目中的对话，并经用户授权向现有线程传信、求助或发起讨论。

## 完成定义
- AC-1 每轮使用最新已提交的项目名称与身份，轮内可重新列举。增删和改名无需重启。目录不含路径或对话正文。
- AC-2 能按项目列出普通对话、按关键词找已完成的消息摘录并回溯来源。先确认项目范围，排除隔离、归档、特殊用途和助手对话。
- AC-3 协作前展示目标和原文，拒绝无投递。通过后可查询本轮发起的协作结果。关闭后旧命令失效。
