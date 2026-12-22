# 接入 SDK 0.3.0 · 第 1 版

## 初始项

- [x] 官方 SDK 安装 · covers: AC-OMNI3-001 · preserves: DI-OMNI3-001
- [x] 录音来源与正常终稿 · covers: AC-OMNI3-002 · preserves: DI-OMNI3-002
- [x] 页面、排序和焦点改变 · covers: AC-OMNI3-003 · preserves: DI-OMNI3-002
- [x] 取消、隐藏与重新打开 · covers: AC-OMNI3-004 · preserves: DI-OMNI3-002, DI-OMNI3-004
- [x] 本地规则与模型确认 · covers: AC-OMNI3-005 · preserves: DI-OMNI3-003, DI-OMNI3-004
- [x] 确认参数与隐私 · covers: AC-OMNI3-006 · preserves: DI-OMNI3-003
- [x] 异步回执和重试 · covers: AC-OMNI3-007 · preserves: DI-OMNI3-004
- [x] 异步结算和协作撤销边界 · covers: AC-OMNI3-008 · preserves: DI-OMNI3-004, DI-OMNI3-005
- [x] 批量和恢复边界 · covers: AC-OMNI3-009 · preserves: DI-OMNI3-004, DI-OMNI3-005
- [x] 原有语音与业务路径 · covers: AC-OMNI3-010 · preserves: DI-OMNI3-001, DI-OMNI3-002, DI-OMNI3-003, DI-OMNI3-004

## 新发现

- 开工基线 5daef553240e787c61f8557819be3b93c73d8f1b。原 540 句与桥接、语音 36 项定向检查通过。

- 录音中换页曾丢弃文本，后台切焦曾错误地置顶，主窗口现保留可编辑终稿并在执行前核对实际焦点和 SDK 版本。覆盖 AC-OMNI3-002 至 004。
- 确认对象和参数绑定、旧回执乱序、无效终稿覆盖已编辑内容均有自动回归。覆盖 AC-OMNI3-005 至 007。
- 独立 SDK 样例使用隔离存储和合成业务数据，按 SDK 契约验证字段归属、离页结算和批次中断。覆盖 AC-OMNI3-008 和 009。
- 自检时暂未勾选。首轮失败后仍保留待验状态，直至下述全量复验通过。

- 首次独立验收 4e36ee3 发现 MCP 环境变量和请求头变更后仍会执行旧批准。AC-OMNI3-005、006 失败。已补项目与服务版本核对、主进程落盘前校验和防并发覆盖测试。原失败证据保留。
- 复测另发现 macOS 对可见窗口发出迟到的隐藏通知会打断新操作。修复后加入原生应用隐藏与恢复检查。以上变更按原 10 项场景整体复验。

## 核销

2026-12-22，独立会话按原合同复验 `be7edab98d7dc48d1f4fa85c4ecefecf1daa1f48`，10 项场景与 5 项设计约束均满足。以上 10 项按[逐项证据](verification.md)核销。真实设备与在线服务的历史人工项不变。
