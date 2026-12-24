# 实施与复验

## 初始项
- [x] 移除旧版兼容和估算，统一执行参数。covers AC-CCR-001，preserves DI-1。
- [x] 不满足要求时引导更新，保留原路径。covers AC-CCR-002，preserves DI-1、DI-2。
- [x] 回归四个 CLI，独立复验后归档。covers AC-CCR-003，preserves DI-3。

## 新发现

- [x] 语音隐私检查禁止返回异常对象的原文。错误类型现在映射到固定提示，原断言保留并通过。covers AC-CCR-002，preserves DI-2。

## 验证

全部条目在 2026-12-24 的独立快照 `ef8ec28398f85cd241083003935cbba9496b5bbe` 完成正式验收。验收员复验新增场景、原四工具场景和全部设计约束，无待验项。命令、退出码、证据与实机范围见[验收记录](verification.md)。
