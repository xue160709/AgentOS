# 原生项目首页的技术实现

## 主窗口如何渲染

1. [内容区选择](../../src/components/project-surface.ts)先判断主页、空白对话或历史线程。[项目设置](../../src/components/ProjectSettingsDialog.tsx)保存多目录和应用绑定。`space.folders[0]` 与 `project.path` 对应，`space.home` 独立记录应用根目录、ID 和启用状态。新项目使用初始主目录下的 `.agentos/`，旧 Runtime 占用时用 `.agentos-home/`。
2. [源码服务](../../electron/project-app/source.ts)和[编译器](../../scripts/project-app/compiler.cjs)检查 `agentos.json`、`client/App.tsx`、TypeScript 类型与导入。开发者可使用 `react`、`@agentos/ui`、`@agentos/sdk` 及客户端内部的相对模块。开发窗口提供 `agentos-app-builder` 和配套声明。
3. [页面入口](../../src/project-app/ProjectAppHome.tsx)启动[专用 Worker](../../scripts/project-app/isolate/worker.js)。QuickJS 内的 [React 渲染器](../../scripts/project-app/guest/renderer.js)只传递有大小限制的组件树和事件标识。生成的代码不能接触 DOM、预加载对象、网络全局变量或 Node。
4. [主窗口](../../src/project-app/NativeTree.tsx)验证节点、属性、层级与权限，在当前文档渲染[宿主控件](../../src/project-app/NativeControls.tsx)。输入先在本地更新，旧事件结果不能覆盖新输入。`Reader` 或 `Writing` 必须独占根节点，通过权限检查后才加载[页面模块](../../integrations/intelligent-pages/kit.tsx)。这条路径不创建 WebView、iframe、WebContentsView 或网站服务。

## 目录与能力

普通会话从创建时的工作目录启动。Claude Code 可用附加目录，Codex 在工作区可写模式下配置额外的可写根，Antigravity 使用 `--add-dir`。DeepSeek Harness 只使用会话工作目录。开发会话和受限文本任务不继承普通会话的附加目录。

[主进程](../../electron/project-app/engine.ts)按项目、来源、会话、版本、目录和权限处理请求。离开时先释放界面。已收到的私有偏好和恢复稿按键保留最新内容，写完后关闭原会话并回收进程。同项目重新挂载要等写入结束。撤销授权仍立即生效。更新将候选版本暂存到[版本目录](../../electron/project-app/releases.ts)，首页报告就绪后才切换。先检查应用的启用、授权和编译状态，再定位运行失败的阶段。

| 接口 | 约束和数据位置 |
| --- | --- |
| [项目和存储](../../electron/project-app/data.ts) | `project.get` 返回当前范围。应用 JSON 存储限 4 MiB。`project-storage.json` 与宿主的 `page-preferences.json` 分开。 |
| 文件与 SQLite | 通过目录 ID 及相对路径访问。文本写入需确认，覆盖前核对原文。查询仅支持受限的单条 SELECT。更新普通表单一字段需复核 rowid、原值，确认并备份。 |
| [模型和技能](../../electron/project-app/tasks.ts) | 逐次确认后执行无工具的文本任务，可查询、停止、重试。 |
| [阅读和写作](../../integrations/intelligent-pages/README.md) | 由受信任页面持有。读取活库使用核对过的临时副本。跨项目传送选段须确认，恢复稿排队保存，原文件冲突时须重读或另存。 |
| [完整 Node](../../electron/project-app/backend.ts) | 单独信任后以系统用户权限启动 `server/index.ts` 对应的进程。应用通过 `server.call` 调用。核对 npm 锁和来源，安装忽略生命周期脚本。版本或依赖变化后复核授权。进程能够访问本项目之外的文件。 |

## 调试入口

- 本地导入可用[六个项目](../../examples/project-apps/README.md)。[主页检查](../../scripts/check-project-app-home.mjs)覆盖交互、主题、异常与卸载。[打包检查](../../scripts/check-project-app-package.mjs)接收产品 Resources 路径，检查编译器、隔离执行环境、阅读查询器和后端类型。
- [实机联动脚本](../../scripts/verify-project-app-full.cjs)使用独立资料和测试配置。给脚本指定 `PROJECT_APP_TEST_RESOURCES` 时，用同一 Electron 测试入口从本机离线包加载实际的主进程、预加载、渲染器和编译器。可用[延迟切页检查](../../scripts/verify-project-app-reader-recovery.cjs)重现选日与关闭的竞态。排查编辑丢失时先区分应用记录、书桌偏好、[编辑恢复队列](../../src/project-app/draft-queue.ts)及磁盘原稿。
- 应用作者需显式处理异步错误。脱离事件或定时器回调链的未处理 Promise 拒绝目前无法由宿主统一捕获。
