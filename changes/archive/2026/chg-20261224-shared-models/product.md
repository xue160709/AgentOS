---
change_id: chg-20261224-shared-models
revision: 1
change_type: product
status: verified
confirmation_source: "本次对话提出三工具共用密钥、保留自带模型，确认整体优化并选择独立正式验收通过后归档"
aligned_at: 2026-12-24T03:36:14Z
verify_policy: blocking
verify_debt: none
impl_commit: 284f891789b434be09331fc72549c81a75c4cd93
verify_commit: 284f891789b434be09331fc72549c81a75c4cd93
base_commit: 0639906e42ba3f4363515770bc89bf7bb405d137
verified_at: 2026-12-24
outcome: 独立正式复验 7 项场景和 4 项设计约束全部通过
---
# 全局模型与个人 API 账号

只知道服务商和 API Key 的用户，应能一次添加模型，在三个兼容工具中明确选择账号，继续使用原来的模型。首次配置不强制切换正在使用的账号。AGY 保留原入口，不接入个人模型。暂不做协议翻译。

## 完成定义

设置、聊天、项目和 Skill 共享同一套候选，失效和不兼容不改变计费来源。工具可以使用不同协议，密钥由主进程保护。以 [场景](ExampleMapping.md) 为准，独立验证锁定实现快照。验证在隔离 Electron、模拟上游和本机 CLI 上进行，不动个人配置或花费余额。真实厂商的供应、授权和计费无法从本地测试推断。
