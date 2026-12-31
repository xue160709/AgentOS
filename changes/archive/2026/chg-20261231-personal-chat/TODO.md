# 首次与日常使用

## 初始项

- [x] 空白电脑。covers AC-PERSONAL-001，preserves DI-1、DI-4
- [x] 首条消息和重开。covers AC-PERSONAL-002，preserves DI-1、DI-2
- [x] 往返项目。covers AC-PERSONAL-003，preserves DI-1、DI-2
- [x] 目录与会话。covers AC-PERSONAL-004，preserves DI-2
- [x] 兼容恢复。covers AC-PERSONAL-005，preserves DI-1
- [x] 自动识别。covers AC-PERSONAL-006，preserves DI-3
- [x] 选择与失效。covers AC-PERSONAL-007，preserves DI-3
- [x] 没有 CLI 和依赖。covers AC-PERSONAL-008，preserves DI-4
- [x] 重新连接。covers AC-PERSONAL-009，preserves DI-3、DI-4
- [x] 主动测试。covers AC-PERSONAL-010，preserves DI-4

## 新发现

- [x] 遇到迁移或个人存储失败，保留旧数据并提供重试。无项目时优先恢复个人对话，已有项目时侧栏保留入口。covers AC-PERSONAL-005，preserves DI-1
- [x] 工具路径失效、版本不可执行、登录未确认时，提供与当前原因相符的动作。covers AC-PERSONAL-006、AC-PERSONAL-009，preserves DI-3、DI-4
- [x] 无 Node.js 和 npm 时，专用运行环境安装失败可回滚。covers AC-PERSONAL-008，preserves DI-4
- [x] 连接入口、设置和重试支持语音定位，密钥字段继续隐去输入内容。covers AC-PERSONAL-001、AC-PERSONAL-008，preserves DI-4

## 验证

修订 1 · 独立正式验收通过 · 2026-12-31T02:32:14+08:00。验收与实现快照均为 `ed48e5999f41a79cc57f80cef5b932a8c1295c2d`。全部 10 个场景、4 项设计约束通过。详见[验收依据](verification.md)、[机器记录](checks.json)与[界面图示](view.html)。

个人入口沿用主窗口与聊天服务。旧空列表标记无需保留。自动检测只读本机状态，主动测试与正式发送分开。真实服务和系统安装不在本次隔离验收范围内。
