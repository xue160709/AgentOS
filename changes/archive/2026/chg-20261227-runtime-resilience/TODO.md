# Agent Runtime 容错与性能 · 开发自检已完成

修订 1，技术变更。用户选择自检完成后直接归档。以下覆盖编号指向[走查表](walkthrough.md)，保护项指向[运行边界](design.md)。[报告](view.html) · [可重复的验证](checks.md) · [实现清单](implementation.sha256)

## 初始项

- [x] T-1 从普通用户的操作建立走查表并执行。covers: J1.1–J6.4。preserves: DI-RT-1、DI-RT-2、DI-RT-3、DI-RT-4。逐项记录 7 条使用路径、25 项检查的故障输入、实际结果、恢复方式和测试位置。[逐项结果](walkthrough.md)
- [x] T-2 修复四端执行、分行和退出。covers: J1.1–J2.5。preserves: DI-RT-1、DI-RT-2。让旧轮数据与新轮应答同包、停止时堵塞写端、丢失尾行换行符、返回插件错误。执行 CLI、路由和 Claude 进程测试，确认首段不丢、拒绝错轮审批、提交后不自动重放、可发下一轮。[故障复核](exploration.md)
- [x] T-3 统一主运行、审批与接收者检查。covers: J3.1–J5.5。preserves: DI-RT-1、DI-RT-3。换窗、两份等待、同模型换助手、首发双击、丢回执换人、旧轮回包、群聊中断与重邀在 Broker、协作测试和窗口脚本中通过。私聊不带到新议题。[换人](evidence/receipt-change.png) · [原样重试](evidence/receipt-retry.png)
- [x] T-4 拆分正文版本和合并写入，优化资料读取、历史快照和增量分行。covers: J6.1–J6.4。preserves: DI-RT-4。注入数据库与文件故障、冷启读回、比较窗口快照和运行时通知。三轮同脚本对照均保留 200 条消息和 11 次通知，短流保存 11 次降至 1 次。[性能记录](evidence/performance.json)
- [x] T-5 复核修复差异和集成结果。covers: J1.1–J6.4。preserves: DI-RT-1、DI-RT-2、DI-RT-3、DI-RT-4。运行类型检查、隔离构建、全量 Electron、项目应用、资料库与 OmniUI 回归。两轮只读审查的缺口已逐项处理，复核 85 个实施文件的指纹。[审查记录](review.md) · [命令和结果](checks.md)

## 走查中追加

- [x] T-6 从第一次使用的角度验证出错后能否继续。covers: J1.1、J2.2、J3.1、J3.4、J4.1–J5.4、J6.2。preserves: DI-RT-1、DI-RT-2、DI-RT-3、DI-RT-4。模拟未配置、拒绝、回执不明、旧稿冲突、附件、成员失效与兼容模式保存失败。375 和 1000 像素组件、生产构建隔离窗口及冷启动测试通过。对照修复前后窗口，旧截图取证时序问题已修正。[新手视角](PainPoints.md) · [冲突处理](evidence/group-edit.png)
- [x] T-7 补齐退出和外部任务回执。covers: J3.3、J3.4、J6.4。preserves: DI-RT-1、DI-RT-4。首个存储一直不返回时仍能停止 CLI。用可控时钟核对重试与取消，模拟初读失败、晚到进度及同线程下一轮，只返回原请求的结果。外部任务与项目相关定向 128 项、退出 3 项及全量测试均通过。[测试明细](evidence/checks.json)

## 边界

没有独立正式验收、线上账号联调或真人可用性研究。数据、账号与外部副作用的边界见[自检说明](checks.md)。
