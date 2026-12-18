---
change_id: chg-20261218-omni-sdk
revision: 1
change_type: technical
status: verified
confirmation_source: explicit_user_statement
aligned_at: 2026-12-18T17:30:13+08:00
verify_policy: blocking
verify_debt: none
impl_commit: 9019e01bbbfc18b9284b6af7c624cae4fa7da954
verify_commit: 9019e01bbbfc18b9284b6af7c624cae4fa7da954
base_commit: 30c2d3715a2fc12d19ef0dbcf3a17fd82a945147
verified_at: 2026-12-18
outcome: 独立正式验收 10 项通过，4 项设计约束均已核对
---

# AgentOS 迁移至 OmniUI SDK 0.2.0

## 已确认决策

按 2026-12-18 本会话要求，在 npm 正式发版后整体升级，使用上游接入指引并反馈可复现的 SDK 问题。独立正式验收通过后归档。

## 现状与范围

原有命令窗共享主窗口的项目、对话、模型和权限，0.1.0 的模型解析器在宿主中额外重建对象及解析假设。迁移到官方 SDK 的业务动作和外部助手桥接，保留自动、命令、聊天三种模式及原授权范围。沿用现有麦克风、聊天和模型服务。仅针对本次实现验证，历史真实设备、在线模型及外部启动等人工项单列。未增加批量操作、持续录音、跨轮撤销或新的模型服务。

## 完成定义

在干净安装中，命令窗和主窗口按[场景](ExampleMapping.md)完成路由、指向、澄清、可信确认及结果反馈。原有口语、动作与交付检查不退化，独立执行者对同一固定版本逐项留存证据。

## 未决问题

无。
