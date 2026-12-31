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

## 微信主 Agent · 2026-12-27

验收使用隔离仓库的固定快照 `c6843539ed9597dee495babf626ef2d87dd8f633`，基线 `4f1a2befd1616fe4cd891917e170b482776d055e`。快照未写入用户分支。场景定义见 [ExampleMapping](ExampleMapping.md)。原先纯文本、手动附件、通知和单选的约束在主 Agent 关闭时保留。

### 开发自检

- `cargo build --offline --locked --manifest-path native/memory/Cargo.toml --bin agentos-memory-desktop` 退出 0。共享标记缺失时不使用搜索结果，私有版本不交给模型。
- `WX_RENDER_PDF=1 node --test --test-concurrency=3 electron/weixin*.test.mjs electron/library-*.test.mjs electron/project-awareness.test.mjs electron/project-chat-broker.test.mjs electron/project-app-discussion.test.mjs native/memory/tests/desktop.test.mjs` 在允许临时套接字的环境退出 0，198/198。首次受限环境中资料库 CLI 与跨项目通信相关 12 项失败，解除本地套接字限制后复跑通过。
- 在 `integrations/Video2PDF` 执行 `/opt/homebrew/bin/python3.14 -B -m unittest discover` 退出 0，43/43。工程独立的 .venv-pdf 安装 WeasyPrint 70，环境不入库。
- 首轮发现口语「我的一个想法」错分为任务及 macOS 临时路径导致技能漏查，修复后对应场景通过。

### 独立验收

- AC-WX-01 至 15 PASS。独立线程在固定快照执行 `WX_RENDER_PDF=1 node --test --test-name-pattern='AC-WX-' electron/weixin-assistant.test.mjs electron/library-service.test.mjs native/memory/tests/desktop.test.mjs` 退出 0，[14 个测试](assistant-evidence/tests.txt)覆盖 15 个场景，零跳过。
- AC-WX-16 PASS。隔离 Electron 加载实际 WeixinPage、样式及模拟 window.weixin，鼠标点击核对[默认关闭](assistant-evidence/before.png)、[开启](assistant-evidence/after.png)、保留既有 tasks 设置、收件箱按钮请求和再次关闭，退出 0。[交互记录](assistant-evidence/report.json)
- PDF 用 pdftotext 核对中文正文。视频用生成的 MP4 和本地字幕，替换下载与付费模型，跳过二次视觉校对。网页用模拟 HTTPS 响应与模拟译文。项目 Broker、群聊编排、记忆原生程序、资料库授权、FFmpeg 抽帧和 PDF 导出使用实际实现。
- 未操作真实微信、线上视频平台或付费账号。未验证真实手机送达、原生分享卡片、登录受限网页、真实模型意图准确率、实际 ASR、Finder 打开或安装发行版。没有修改 newAgentOS 和原 Video2PDF 项目。

- 最终复核：`npm run typecheck`、`node_modules/.bin/vite build`、`git diff --check` 均退出 0。验收快照变更的 52 个文件与当前实现逐字节一致。

### 后续增量 · /new

AC-WX-17、18 为新增开发回归，不计入前述 16 项独立验收。模拟本人手机来信、重复投递、普通与主 Agent 上下文切换、桌面输入、迟到回复和并发视频任务。`WX_RENDER_PDF=1 node --test electron/weixin*.test.mjs` 退出 0，30/30，通过类型检查与 git diff --check。未接真实微信。

## Video2PDF 项目对话修复 · 开发自检

任务 4ea590b6 已生成视频、字幕、截图和 Markdown。原安装包直接运行内置脚本，未携带项目的 WeasyPrint 环境，Pandoc 在排版时报错。使用已注册项目的 CLI 重排原稿及截图，PDF 为 9 页、8 张图片、1,631,968 字节。通过现有桌面入口手动发送一次，界面显示「已提交到微信」，未核实手机接收。

- `WX_PROJECT_CLI=../Video2PDF/video2pdf WX_RENDER_PDF=1 node --test electron/weixin*.test.mjs` 通过 33 项。真实项目对话调度器、隔离工作区、模拟微信和模型事件，视频以合成 MP4 验证真实抽帧、排版和正文，译文使用本机项目 CLI。缺失项目、重复项目、无成品均不发送附件。
- Video2PDF 项目运行 `/opt/homebrew/bin/python3.14 -B -m unittest discover` 通过 43 项。另模拟公开下载失败，确认仅调用一次下载器且未启动浏览器。
- 本次未替换正在使用的安装版，未重新联网下载或调用付费模型。上述自检不涵盖更新安装后由真实微信触发、项目模型自主执行和手机收件全流程。

- 类型检查、Vite 构建、独立目录 macOS arm64 打包和包内资源检查通过。测试包使用本机临时签名，codesign 严格校验通过，已核对 app.asar 主进程含项目 CLI 指令。未公证或安装。
