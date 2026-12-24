# 聊天渲染
- [x] AC-CHATUI-001 / DI-1 原生流式控件、派生值及状态
- [x] AC-CHATUI-002 / DI-2 替换模型指令，关闭旧脚本与代发路径
- [x] AC-CHATUI-003 / DI-2 验证围栏、错误和状态隔离
- [x] AC-CHATUI-004 / DI-1 原生样式与自检
- [x] AC-CHATUI-005 / DI-3 普通聊天专用 HTML 插图

## 2026-12-25 · revision 1 · 开发自检
- npm run typecheck 退出 0。下面的定向测试退出 0，62/62。覆盖协议、流式切片、无效输入、上下文、运行时、OmniUI 回归。保留普通 Markdown 与项目卡片路径。
- node --test electron/chat-intelligent-ui.test.mjs electron/agent-context-home-skill.test.mjs electron/agent-backend-routing.test.mjs electron/omni-intent-voice.test.mjs electron/chat-run.test.mjs electron/project-chat-contract.test.mjs
- node scripts/check-chat-ui.mjs 退出 0。使用生产 Transcript 和样例消息，在独立 Chrome 页面验证控件焦点、计算、重置、同名隔离、旧脚本、只读和无授权上下文、HTML 清理。使用真实主题变量固定媒体条件，截图见 [浅色](light.png) / [深色](dark.png)。构建提示已有两个语言包 loaded 键重复。
- 版本基准与工作区相关文件指纹见 [清单](files.sha256)。含共享文件的当前快照，不能把全部差异认作本次改动。
- 五项正式场景延后。未实拨外部模型，未测试打包 Electron 全链路、完整键盘操作和长期历史恢复。旧验收脚本对 show-widget 可执行性的断言已不适用。
