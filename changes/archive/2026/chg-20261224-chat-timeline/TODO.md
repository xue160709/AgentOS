# 聊天执行过程

## 初始项

- [x] 分段思考及正文顺序。covers AC-CHAT-001，preserves DI-1
- [x] 工具分组、输入结果及失败。covers AC-CHAT-002，preserves DI-1、DI-3
- [x] 子代理面板与并发隔离。covers AC-CHAT-003，preserves DI-2、DI-3
- [x] 取消、审批及迟到事件。covers AC-CHAT-004，preserves DI-4
- [x] 兼容历史和恢复。covers AC-CHAT-005，preserves DI-4
- [x] 四端实跑与界面核验。covers AC-CHAT-006，preserves DI-1 至 DI-4

## 新发现

- AC-CHAT-003 / DI-2、DI-3 初验发现子代理回复首行被箭头旋转样式命中，正文可能重叠。限定为箭头专属类，新增摘要方向和按钮内边界断言，初验截图和坐标独立保留，原脚本复验通过，修正英文单步计数并复核中英文截图。
- AC-CHAT-004 / DI-4 审批通过后子工具误入主对话，旧窗口可能接收迟到消息。已按请求和步骤归属处理。
- AC-CHAT-005 / DI-4 同编号思考跨轮错位、冷启动残留计时。已加入热读、落盘和冷读回归。

## 验证

2026-12-24，隔离版本 1d678f50，独立正式验收 AC-CHAT-001 至 006 和 DI-1 至 4 全部通过。四端首次实跑及最终回放使用相同输入。Codex 只返回思考事件，Claude Code 通过本机已有兼容端点运行。详见[实跑环境、复验命令和逐项证据](verification.md)。
