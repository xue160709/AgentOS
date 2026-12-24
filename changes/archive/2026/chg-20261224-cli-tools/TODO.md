# 交付清单
## 初始项
- [x] 四工具检测、安装和首次使用。covers AC-CLI-001、AC-CLI-002，preserves DI-1、DI-2。
- [x] 检查更新、安全更新与权限边界。covers AC-CLI-003、AC-CLI-004、AC-CLI-005，preserves DI-2。
- [x] 模型选择、历史和恢复。covers AC-CLI-006，preserves DI-1、DI-3。
- [x] 移除 SDK、改用本机 CLI，保留对话、审批及工具。covers AC-CLI-007、AC-CLI-008、AC-CLI-009，preserves DI-3、DI-4。
## 新发现

- [x] 保存路径或程序文件变化时终止旧操作，防止误替换。仅修复带对应标记的托管安装残留。covers AC-CLI-001、AC-CLI-002、AC-CLI-004，preserves DI-2。
- [x] 首轮发现默认 Claude Code 2.1.39 无法识别转发参数。按程序能力选项启动，旧版用量明确标为估算。原始失败路径、两版操作与中英文呈现均经独立复验。covers AC-CLI-008、AC-CLI-009，preserves DI-1、DI-4。

## 完成凭据

以上各项于 2026-12-24 在独立快照 `d3aeb63c4afb0996e7b6912ac829a79033849576` 完成正式复验。第 1 版全部通过，无待验项。安装器、两版真实 CLI、界面和运行时证据，命令与退出码、实际范围及未覆盖环境见[验收记录](verification.md)。自检的真实下载和正式验收的受控安装分开计入。无需对用户现有安装做任何更改。
