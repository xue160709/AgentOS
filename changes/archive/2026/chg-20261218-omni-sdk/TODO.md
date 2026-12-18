# SDK 迁移 · 第 1 版

## 初始项

- [x] 同版正式依赖 · covers: AC-OMNI-001 · preserves: DI-OMNI-001
- [x] 点击、编辑语音与本地命令 · covers: AC-OMNI-002 · preserves: DI-OMNI-002
- [x] 按本轮界面提议 · covers: AC-OMNI-003 · preserves: DI-OMNI-002, DI-OMNI-003
- [x] 拒绝未经允许的提议 · covers: AC-OMNI-004 · preserves: DI-OMNI-003
- [x] 等待期间切换或目标缺失 · covers: AC-OMNI-005 · preserves: DI-OMNI-003, DI-OMNI-004
- [x] 多候选仍需确认 · covers: AC-OMNI-006 · preserves: DI-OMNI-003, DI-OMNI-004
- [x] 可信确认只生效一次 · covers: AC-OMNI-007 · preserves: DI-OMNI-004
- [x] 明确回执与错误恢复 · covers: AC-OMNI-008 · preserves: DI-OMNI-003, DI-OMNI-004
- [x] 超时和晚到回复 · covers: AC-OMNI-009 · preserves: DI-OMNI-004
- [x] 独立命令窗的其他路径 · covers: AC-OMNI-010 · preserves: DI-OMNI-002, DI-OMNI-003, DI-OMNI-004

## 新发现

- 只替换依赖时，原口语回放有 43 句偏差。上游独立复现其中 41 句来自页面与实体动作的约束变化，2 句是明确的页面摘要问句。已分开声明并限制只读问句匹配，原语料预期未改。
- 上游复核了“周报那条”的指向歧义。主窗口先按可见完整标题核对，不截短“我写周报”这类标题，裸指代继续核对 SDK 焦点。
- 首页加载时可能出现不相关的状态更新。打开及刷新任务卡只在原项目、原卡、索引及权限均有效时继续。
- 默认并发下，本地运行时慢启动测试有一次未退出，单独 28 项和受限并发全套通过。默认 Node 26 的 Electron 安装没有产出应用文件，使用 Node 22 重新干净安装成功。
- 生产版隔离双窗口已覆盖输入框、受控外部打开、按名称和焦点选定、模型拒绝、确认、隐藏与超时。另设 Project Chat 通道检查主进程接收的目标及侧栏更新。

## 验收状态

2026-12-18，revision 1，独立正式验收。固定版本 `9019e01bbbfc18b9284b6af7c624cae4fa7da954`，10 项通过，0 项失败或跳过。四项设计约束均已核对。见[逐项结论与复验步骤](verification.md)和[独立读回](evidence/readback.log)。

- 干净安装后的三包官方 0.2.0 已核对，类型、6 项审计、Apple Speech 助手和两种构建通过。
- 完整测试在干净副本中先发现本地应用测试夹具锁文件被 Git 忽略，经离线生成后与原工作区一致。并发重跑触发旧慢启动测试的时序问题。串行完整执行 589/589，未改该测试。
- 独立生产和开发双窗口各通过 23 组，项目会话 1 组，补充连续操作 4 组。没有修改历史真实设备或在线模型场景的状态。
