# 聊天文件和终端目录 · 第 1 版
- [x] 项目内文件预览。主聊天和 BTW 的链接均可进入 PDF、HTML、音视频页。音视频默认暂停且切走暂停。相同引用回到原标签。
- [x] 终端首次输入前在底部选择启动目录，单文件夹不显示选择条。
- [x] 图片现状检查。主聊天内嵌图片、附件缩略图可以显示。项目相对路径图片未加载，BTW 以纯文字展示图片语法，本次只检查。
- [x] 独立复验 AC-01 至 AC-05。

## 2026-12-25 开发自检
项目路径由主进程解析，预览只授权单文件。HTML 在隔离框架内打开，外部依赖不加载。媒体按范围读取，首轮发现 WAV 时长异常，已修复并验证跳转。使用临时目录和本机静音播放，样本为 PDF、独立 HTML、WebM 和 WAV，BTW 由本地模拟 CLI 回答。
首轮独立验收 b5e05892be7772124d79a9ad13374b68c8bcb5ed 的构建、类型检查、50 项回归、原侧栏 5 项和协作流程均通过。新验收 AC-03、04、05 通过。AC-01、02 的 PDF 由于添加初始缩放参数出现白屏，撤销该参数并增加画面断言后重验。

## 第二轮独立验收
固定快照 5b87398e3bdb40138053e4701fd54dba39b69f83，源自 52782b7 工作区，含当前多目录项目功能。未提交主仓库。
- 独立执行 node_modules/.bin/vite build 和 node_modules/.bin/electron scripts/verify-collaboration-window.cjs --workspace-media，退出 0。AC-01、02 两处 PDF 均看到第 1/1 页及正文，HTML 可读且没有桌面桥，视频音频默认暂停、静音播放与拖动成功。AC-03 越界和符号链接均被拒绝。AC-04 切换第二目录后 pwd 正确，单目录无选择条。AC-05 图片检查完成，范围同上。[结果](evidence/report.json) · [截图](view.html)
- npm run typecheck、node --test electron/desktop-seam.test.mjs electron/collaboration.test.mjs electron/project-content.test.mjs（50 项）、node_modules/.bin/electron scripts/verify-collaboration-window.cjs --side-tabs（[原侧栏 5 项](evidence/side.json)）均退出 0。
- 未验证外网站点、所有编解码器、真实模型或安装包。PDF 初始为原生比例，可点左上角收起缩略图或拖宽侧栏。
