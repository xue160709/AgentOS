# Gemini Live

第 1 版已实现。下列勾选记录开发自检，真实服务验证单列。见[自检记录](verification.md)。

- [x] 全局设置中保存、更换、移除密钥，未创建项目也能从小窗口前往配置。AC-LIVE-01/02 · DI-1/2
- [x] 双向音频、实时字幕、静音、打断、收起、断线重试与资源释放。AC-LIVE-03/04 · DI-2/3
- [x] 本次通话授权项目访问，按次核对任务与分享片段，保留原有审批。AC-LIVE-05/06 · DI-4
- [x] 隔离构建主进程、预加载与两个页面，检查 macOS arm64 应用包。
- [x] 修复 Live 跳过页面目录、界面命令重复确认、项目网页被误判为编辑中。打开设置和资料库时保留原页面。增加 Bot 在用与归档数量查询，仅回传计数。
  - 开发自检通过。运行 `npm run typecheck`、`node --test electron/{gemini-live,omni-readback,omni-voice-session,omni-discovery,voice-reliability}.test.mjs`（72 项）、`node scripts/build-voice-dev-fixture.mjs` 和 `node_modules/.bin/electron scripts/verify-voice-window.cjs --gemini-live --dev-fixture`（9 组）。双窗口使用模拟服务、项目网页和 Bot 数据，核对页面到达、返回后未重建网页会话及计数。
- [ ] 使用真实 Google 凭据、系统钥匙串、麦克风和扬声器实拨，确认中文多轮、插话、真实 Agent 任务回执。AC-LIVE-07
