# 开发自检 · 2026-12-24

- 腾讯源码固定在 [ffc7ae1](https://github.com/Tencent/openclaw-weixin/tree/ffc7ae1686e84da944579af37f4fbef522183688)。取 src/api/api.ts 和 types.ts，保留 MIT 许可，去掉 OpenClaw 配置、路径查找和日志，登录按该版 src/auth/login-qr.ts 实现。未安装 OpenClaw Gateway。
- 腾讯真实接口匿名取码返回 qrcode 和 URL 形式的 qrcode_img_content，查询返回 wait。无账号绑定、无真实收发。
- npm run typecheck 和 node_modules/.bin/vite build 通过，包含主进程、preload 与渲染层。构建有大包警告，未打包安装。
- node --test electron/weixin.test.mjs electron/app-navigation-history.test.mjs 通过 9/9。微信、存储和模型模拟，覆盖 PIN、重用二维码、模型切换、上下文、游标恢复、去重、仅本人、登录失效、退出期间迟到结果、重定向域名限制。
- 临时用户目录运行 Electron 构建。模拟微信与加密存储，核对导航首项、返回和前进、设置页和聊天共用一次取码、隐藏和恢复、登录后 CLI / 模型与输入框、退出。未用真实微信凭证或调用付费模型。
- validate_electron_foundation.py 失败。该脚本要求 electron-vite 及其 dev、watch、配置与环境变量，本项目使用 vite-plugin-electron。未改构建框架。

仍待本人扫码、系统加密存储跨重启、真实 CLI 与手机互发验证。当前进程保留最近约 100 条文字，向模型带入最近 15 条，退出或重启清空文字。仅登录凭证、去重 ID 和游标加密落盘。未做正式独立验收。

## 修订 2 · 2026-12-24 开发自检

- AC-4、AC-5 复用腾讯同一提交的 src/cdn/aes-ecb.ts、src/cdn/cdn-url.ts、src/media/mime.ts。主进程仅通过系统选择器取得文件、读取用户主动选择的剪贴板图片。单次最多 100 MiB，下载按单文件限制。此值为本机资源限制，微信后端可能更严格。文字和附件分开发送。收到的原始文件不交给模型，语音有转写才用于对话。无转写保留微信原文件。
- AC-6 微信账号偏好默认关闭，启用任务通知可发送各项目对话和自动化任务的标题及完成或失败状态。日报按本地时间汇总应用观察到的完成和失败数，不补发历史日报。单题单选仅对主窗口拥有的项目问题生效，10 分钟内凭一次性编号作答。权限请求不发送到微信。主动发送需要已保存的本人会话上下文，远端拒绝时不自动重发。
- npm run typecheck、node_modules/.bin/vite build、git diff --check 均通过。node --test electron/weixin.test.mjs electron/app-navigation-history.test.mjs electron/project-chat-broker.test.mjs 共 52/52 通过，其中微信 13 项。含模拟 CDN 加密往返、类型、去重、会话、转写、引用、输入状态、来源校验、通知、失效与重复答题、取消和错误。
- 隔离 Electron 构建，模拟微信、系统文件选择与凭证存储。核对扫码入口、前进后退、隐藏恢复、登录后模型、收件另存入口、文件和文字按钮（请求类型 4 和 1）、日报开关和时间显示。未实际连接个人账号或向外发送文件。最终补了图片存储后缀识别、保存反馈、答题时二次校验及设置说明间距，随后重新运行上述测试、类型检查和构建。
- 微信服务端主动推送配额、真实 CDN 和真实模型、系统剪贴板确认与保存弹窗、跨重启恢复及手机收发仍待联调。未打包、提交或推送。本地 changes 目录由项目 .gitignore 排除。

## 集成回归修复 · 2026-12-24

- 先在共享工作区复现 6 项失败。微信自身的收发测试通过，遗漏集中在 4 项 Omni 覆盖检查、1 项窗口接口隔离和 1 项动态翻译检查。
- 15 个微信控件补充可读名称，验证码、消息和发送等操作标记为敏感。主窗口精确接口清单加入微信，项目与运行时窗口分别只允许 projectChat 和 runtimeChat。增加微信状态、通知、角色及错误提示的双语非空检查。
- 共享工作区 63/63 项针对性测试通过。命令为 node --test --test-concurrency=1 electron/omni-intent-voice.test.mjs electron/project-chat-ipc.test.mjs electron/ui-locale-keys.test.mjs electron/weixin.test.mjs。扫描结果为 74 个 TSX 文件，444 个原生和 79 个自定义交互控件均有标注。
- 分支 feature/weixin 以 origin/main 6c2edf0 为基线。基线实际 333 个原生控件，新增 15 个。分支为 62 个 TSX 文件，348 个原生、66 个自定义交互控件，缺口均为 0。基线的 RecentChats 动态翻译前缀误报单独修复。复用群聊分支 8883e43 的四个 CLI 纯文本调用依赖，没有合入群聊页面。
- 分支生产构建以隔离目录启动 Electron，模拟微信和系统对话框，观察两个入口共用一次扫码、前进后退、导航隐藏恢复、登录后模型、文件与文本消息、定时汇总设置。没有使用真实微信账号。
- 分支代码提交 c951f32。node --test --test-concurrency=1 electron/*.test.mjs 共 691/691 通过，无跳过。npm run typecheck、node_modules/.bin/vite build 与 git diff --check 通过。上述均为开发自检。实际账号绑定、跨重启凭证恢复、真实 CLI 对话和手机送达不在本次验证内。
