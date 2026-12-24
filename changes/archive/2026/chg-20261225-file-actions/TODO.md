# 工作区文件操作 · 第 1 版

- [x] AC-01 文件与子目录的路径、定位和打开行为。
- [x] AC-02 主聊天和 BTW 右键菜单，远程网址只可复制。
- [x] AC-03 预览与媒体标签绑定原文件，覆盖第二目录与带空格名称。
- [x] AC-04 已删除文件、越界路径与越界符号链接均不触发系统操作。

## 独立桌面验收

首个隔离构建漏带 integrations，补齐后在 49c9e3a0 上通过四项操作。额外检查发现启动目录条占用半屏，搜索结果需要绑定来源目录。修复后新增高度、启动目录及两目录同名搜索断言。

最终固定快照 23023e6661463c321227bdb2807d0ad17ae17c8b。独立执行 node_modules/.bin/vite build 和 node_modules/.bin/electron scripts/verify-collaboration-window.cjs --file-actions。使用真实 Electron 窗口、预加载、IPC 与临时文件。BTW 使用本地模拟 CLI。拦截 clipboard.writeText、shell.showItemInFolder 和 shell.openPath 核对实参，未验证真实剪贴板或 Finder 窗口。[调用记录](evidence/actions.json) · [界面](view.html)

开发自检通过 npm run typecheck、node --test electron/desktop-seam.test.mjs electron/collaboration.test.mjs electron/project-content.test.mjs（50 项）。隔离提交仅用于验证，未提交到主仓库。

附加回归 --workspace-media 首次出现[原生 PDF 空白超时](evidence/pdf-timeout.png)，同一快照原样重跑退出 0，已查看[主聊天](evidence/main-embed.png)和 [BTW](evidence/btw-embed.png) 的 PDF 第 1 页。偶发原因未定位。归档时工作区另有写作编辑器快捷键变更，未包含在固定快照中。
