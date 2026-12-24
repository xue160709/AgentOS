---
change_id: chg-20261224-recent-usage
revision: 2
change_type: product
status: verified
confirmation_source: explicit_user_statement
aligned_at: 2026-12-24T16:05:25+08:00
verify_policy: blocking
verify_debt: none
verify_commit: 056b7412fae973c64cce0ff6e452dcb25a9065ab
verification_scope: isolated_source_copy
verified_at: 2026-12-24
---

# 最近对话、Token 用量与思考强度

在项目列表下方查看本机四工具和工作区的最近主对话。在聊天内查看子代理。全局设置首页查看总量、各工具与明细。不另建历史页面，不引入热插拔。

按用户补充要求，聊天输入区提供可用的思考强度。主窗口和 Runtime 复用同一模型选择与请求规则。未指定时采用工具默认行为，切换强度应保留当前会话。

完成定义见 [验收场景](ExampleMapping.md)。运行四个真实 CLI，分别核实主回复、子任务归属、重新打开和计量。已删除、未记录或无法识别的内容不可猜测补齐。历史数据只在本机处理。
