---
change_id: chg-20261231-personal-chat
revision: 1
change_type: product
status: verified
outcome: verified
impl_commit: ed48e5999f41a79cc57f80cef5b932a8c1295c2d
verify_commit: ed48e5999f41a79cc57f80cef5b932a8c1295c2d
verified_at: 2026-12-31T02:32:14+08:00
implementation_snapshot: a4cbb7f2fe7f9d2d7b1b3d15028b77829c327606c040ace72f520a2fe7042569
verify_debt: none
confirmation_source: 用户确认取消初始化引导、自动检测 CLI、无项目直接聊天、按需引导，选择独立正式验收通过再归档
aligned_at: 2026-12-31T00:05:37+08:00
verify_policy: blocking
---
# 打开就能聊天

首次启动和日常使用共用主界面。电脑上有合适的工具就减少操作，缺工具、登录或依赖时才显示下一步。保留已有对话、默认选择、停用、项目授权及手动安装路径。

## 完成定义

没有项目和工具时能进入主窗口、写草稿、查看全局内容、连接工具、取得第一条回复并重开续聊。侧栏可随时重新进入个人对话。规则与恢复见 [场景](ExampleMapping.md)，结构与边界见 [设计](design.md)。

## 验证范围

对固定版本进行独立验收。真实 Electron、隔离主目录和合成项目，模拟外部安装源、授权、CLI 或模型响应并明确记录，覆盖真实本地状态与请求计数。没有真实服务调用、发布、安装到系统或代码推送要求。
