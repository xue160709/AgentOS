---
change_id: chg-20261224-claude-current
revision: 1
change_type: product
status: verified
confirmation_source: "用户明确不考虑旧版 Claude Code，延续四个 CLI 统一管理和独立正式验收通过后归档的要求"
aligned_at: 2026-12-24T06:16:54Z
verify_policy: blocking
verify_debt: none
impl_commit: ef8ec28398f85cd241083003935cbba9496b5bbe
verify_commit: ef8ec28398f85cd241083003935cbba9496b5bbe
verified_at: 2026-12-24
outcome: 本轮 3 个场景、3 项约束和四工具回归 9 个场景、4 项约束均由独立验收员验证通过
base_commit: 1493afcd4bd6bef3fcceabfec6444eaf1605c724
previous_verify_commit: d3aeb63c4afb0996e7b6912ac829a79033849576
---
# Claude Code 使用当前协议

Claude Code 只使用支持完整聊天参数的本机程序，不再适配旧版。用户可以在「模型与工具」升级或明确选择其他程序。四个工具的管理、账号和会话规则沿用前次交付。

## 完成定义

[本轮场景](ExampleMapping.md)与[设计约束](design.md)在新隔离快照上独立复验全部通过，同时对照既有四工具场景（`chg-20261224-cli-tools`）回归。支持的 Claude Code 使用本机 2.1.314 并连接模拟模型服务。旧版只检验拒绝与更新提示，不作为可用对话环境。不更新用户电脑上的程序、账号或 PATH。
