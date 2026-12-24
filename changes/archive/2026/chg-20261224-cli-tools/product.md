---
change_id: chg-20261224-cli-tools
revision: 1
change_type: product
status: verified
confirmation_source: "用户确认按讨论方案完成整体优化，彻底移除 Claude Code SDK，四个 CLI 统一管理，独立正式验收通过后归档"
aligned_at: 2026-12-24T05:08:07Z
verify_policy: blocking
verify_debt: none
impl_commit: d3aeb63c4afb0996e7b6912ac829a79033849576
verify_commit: d3aeb63c4afb0996e7b6912ac829a79033849576
verified_at: 2026-12-24
outcome: 独立正式复验 9 项场景与 4 项设计约束全部通过，失败与跳过均为 0
base_commit: 1493afcd4bd6bef3fcceabfec6444eaf1605c724
---
# 模型与工具

在全局设置管理 Claude Code、Codex、DeepSeek Harness 和 Antigravity。本机工具负责执行，应用帮助用户发现、安装、更新以及使用兼容模型。首次使用可以只装一个，允许全部停用。已有记录和个人账号保留。

## 完成定义

[验收场景](ExampleMapping.md) 和 [设计约束](design.md) 在独立实现快照上全部通过。macOS 为本轮实机目标，安装和更新使用隔离目录、受控发行源和临时可执行文件，聊天使用本机 CLI、模拟上游和合成凭据。验收不能修改用户的真实安装或登录状态，不发生 API 费用。官方联网供应、登录授权、系统权限和其他平台的真机结果单独说明。
