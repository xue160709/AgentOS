# 原生与 Web 项目首页的技术实现

## 发现和绑定页面

[页面注册表](../../electron/project-app/pages.ts)按项目标识与页面标识定位页面，扫描项目的 .agentos/pages 子目录，并合并本机选择的外部目录。[页面管理](../../src/project-app/PagePlugins.tsx)提供启停、更新、回退及解除绑定。清单发现不执行代码。

## 主窗口如何渲染

1. [内容区选择](../../src/components/project-surface.ts)先判断主页、空白对话或历史线程。[项目设置](../../src/components/ProjectSettingsDialog.tsx)保存多目录和应用绑定。`space.folders[0]` 与 `project.path` 对应，`space.home` 独立记录应用根目录、ID 和启用状态。新建首页使用主目录下的 `.agentos/pages/home/`。
2. 原生模式的[源码服务](../../electron/project-app/source.ts)和[编译器](../../scripts/project-app/compiler.cjs)检查 `agentos.json`、`client/App.tsx`、TypeScript 类型与导入。开发者可使用 `react`、`@agentos/ui`、`@agentos/sdk` 及客户端内部的相对模块。开发窗口提供 `agentos-app-builder` 和配套声明。
3. 原生[页面入口](../../src/project-app/ProjectAppHome.tsx)启动[专用 Worker](../../scripts/project-app/isolate/worker.js)。QuickJS 内的 [React 渲染器](../../scripts/project-app/guest/renderer.js)只传递有大小限制的组件树和事件标识。QuickJS 中的代码不能接触 DOM、预加载对象、网络全局变量或 Node。
4. [主窗口](../../src/project-app/NativeTree.tsx)验证节点、属性、层级与权限，在当前文档渲染[宿主控件](../../src/project-app/NativeControls.tsx)。输入先在本地更新，旧事件结果不能覆盖新输入。
5. Web 模式用 [构建器](../../electron/project-app/build-v2.ts)和[打包脚本](../../scripts/project-app/bundle-v2.cjs)处理唯一的 `client/main.ts` 或 `client/main.tsx`、相对模块、样式和静态资源。[独立 WebContentsView](../../electron/project-app/web-view.ts)加载应用专用协议 `agentos-app:`，隔离临时浏览器分区、导航与弹窗。渲染代码可以使用 DOM，通过限定的 SDK 请求宿主操作，拿不到主窗口通用桥。外联按获准的 HTTPS 来源判断。
6. [页面布局](../../src/project-app/web-layout.ts)同步内容区边界并避开宿主弹窗。普通工作台的 [RuntimePreview](../../src/components/RuntimePreview.tsx)只恢复自己仍挂载的预览，避免切换项目后旧子视图盖住新页面。

## 源码、依赖与发布

- [清单](../../electron/project-app/source-manifest.ts)保留 `api: 1` 原生入口，`api: 2` 明确选择 `native` 或 `web`。绑定原有应用时保留 ID。[开发指南](../../src/project-app/catalog.ts)和配套声明由宿主提供。已存在的手写指南不会被直接覆盖，恢复开发会话也能获知现行接口。
- `client` 和 `server` 各自管理 npm 清单。存在依赖时要求 v2 或 v3 锁文件及匹配的官方源与完整性信息。[安装器](../../electron/project-app/npm-install.ts)按锁和环境校验缓存。默认关闭安装脚本，声明 `installScripts` 后还要单独批准。系统软件缺失时提示处理，不自动安装系统软件。
- [Web 构建缓存](../../electron/project-app/build-cache.ts)只保存前端编译产物，每个页面最多三份。每次打开仍核对授权和锁文件。项目、版本、目录身份、依赖环境、构建器与 SDK 一致时，将产物复制到独立运行目录，校验通过后使用。缓存缺失或损坏会重新构建。含安装脚本的页面不复用产物。后端独立准备，阅读资料仍由插件按当前请求读取。
- [打开页面](../../src/project-app/ProjectAppHome.tsx)超过 800 毫秒时显示当前步骤，构建中可取消。构建期间连续点选侧栏栏目时，[宿主](../../electron/project-app/engine.ts)按本次打开请求记录最后选择，在启动后端前从清单确认栏目。已显示的 Web 页面优先在原视图内切换。插件未接管的栏目会重新挂载，保留各自的资料源和设置。
- [源码快照](../../electron/project-app/source.ts)区分源码与依赖、缓存、数据目录。授权绑定来源、项目目录和版本，授权后再核对源码。候选暂存后须有可见内容并通过首屏检查才成为当前版本。[开发回执](../../electron/project-app/build-feedback.ts)在开发流程记录 `.agentos-build.json`，按构建、暂存、预览与就绪区分结果。回退保留业务数据和工作目录修改。

## 目录与能力

普通会话从创建时的工作目录启动。Claude Code 可用附加目录，Codex 在工作区可写模式下配置额外的可写根，Antigravity 使用 `--add-dir`。DeepSeek Harness 只使用会话工作目录。开发会话和受限文本任务不继承普通会话的附加目录。

[主进程](../../electron/project-app/engine.ts)按项目、来源、会话、版本、目录和权限处理请求。离开时先释放界面。已收到的私有偏好和恢复稿按键保留最新内容，写完后关闭原界面会话并回收不再使用的进程。应用任务的生命周期见下节。同项目重新挂载要等写入结束。撤销授权仍立即生效。更新将候选版本暂存到[版本目录](../../electron/project-app/releases.ts)，首页报告就绪后才切换。先检查应用的启用、授权和编译状态，再定位运行失败的阶段。

| 接口 | 约束和数据位置 |
| --- | --- |
| [项目和存储](../../electron/project-app/data.ts) | `project.get` 返回当前范围。应用 JSON 存储限 4 MiB。`project-storage.json` 与宿主的 `page-preferences.json` 分开。 |
| 文件与 SQLite | 通过目录 ID 及相对路径访问。文本写入需确认，覆盖前核对原文。查询仅支持受限的单条 SELECT。更新普通表单一字段需复核 rowid、原值，确认并备份。 |
| [模型和技能](../../electron/project-app/tasks.ts) | 旧 `tasks` 逐次确认后执行无工具的文本任务，离页停止。新版 `agent` 独立管理调用和公开结果。 |
| [项目插件](page-plugins.md) | 页面自行持有业务逻辑和依赖。跨页导航只面向同项目已启用页面。 |
| [完整 Node](../../electron/project-app/backend.ts) | 单独信任后以系统用户权限启动 `server/index.ts` 对应的进程。应用通过 `server.call` 调用。核对 npm 锁和来源，默认忽略生命周期脚本。新版支持相对模块以及 CommonJS 和 ESM。版本或依赖变化后复核授权。进程能够访问本项目之外的文件。 |

## 应用任务与服务

- [SDK 类型](../../src/project-app/extensions.ts)分开表示一次调用、会话和业务对象。`agent.capabilities()` 返回在当前范围可用的模型、技能、Bot、已获准会话和不可用原因。`agent.run` 以 `kind`、`key` 和任务内容发起调用，可带业务对象 ID 及版本。短后端调用使用 `server.call`，长计算使用 `kind: 'server'`。经授权的对话与群聊由[聊天运行时](../chat-agent-runtime/technical.md#项目应用的调用与追问)处理。
- [运行记录](../../electron/project-app/runs.ts)由宿主管理，保留有限的公开事件与状态。应用用 `list/get/events` 重新连接，按游标补读。显式重试使用新键。离开页面不会重发或自动取消新版调用。退出应用后未完成的记录标为中断。更新、解绑或撤权会使旧范围失效。服务日志和公开结果不能充当完整聊天记录。
- [服务管理](../../electron/project-app/services.ts)要求 `agent`、`services` 权限及服务清单。Python 在独立环境安装锁定版本的 wheel，CLI 使用程序名和声明参数，标准输入输出用于短计算。指定端口的服务经过健康检查，外接 HTTP 限本机回环地址。受信任的进程具有当前系统用户权限。应用访问模型历史与工具的授权不约束进程自行访问本机资源的能力。
- [文件结果](../../electron/project-app/service-files.ts)使用标识、大小和到期时间，读取接口为 `agent.read`。本机服务的文件上限 128 MiB，每次读至多 256 KiB，有效期 24 小时。读取需仍处于获准的应用范围。

## 页面身份与资料

页面清单的 navigation 定义菜单，replaces 声明旧入口映射。项目路径有交集时才提供旧入口信息，绑定不继承旧授权。

[目录授权](../../electron/project-app/folder-identity.ts)将资料目录的物理身份与版本绑定。外部插件的完整 Node.js 权限需要单独确认。

阅读资料识别、查询、书桌关联和写作草稿均由插件实现。主程序构建不需要这些目录。

## 调试入口

- `npm run test:project-app` 覆盖构建、授权、SDK、服务、组件与示例。实机窗口使用 `PROJECT_APP_TEST_BACKGROUND=1` 可禁止测试窗口显示和抢焦点。用[原指令验证](../../scripts/verify-project-app-command.cjs)重现项目模型继承，用[兼容验证](../../scripts/verify-project-app-compat.cjs)检查旧工作台可见性和草稿。[论文工作台](../../examples/project-app-sdk/README.md)列出示例与权限。

- [设置检查](../../scripts/check-project-settings.mjs)使用模拟选择器。[页面注册测试](../../electron/project-pages.test.mjs)覆盖项目隔离、外部目录重定位和旧源码保留。
- 本地导入可用[六个项目](../../examples/project-apps/README.md)。[主页检查](../../scripts/check-project-app-home.mjs)覆盖交互、主题、异常与卸载。[打包检查](../../scripts/check-project-app-package.mjs)接收产品 Resources 路径，检查编译器、隔离执行环境和后端类型。
- 排查编辑丢失时先区分应用记录、书桌偏好、[编辑恢复队列](../../src/project-app/draft-queue.ts)及磁盘原稿。
- 应用作者需显式处理异步错误。脱离事件或定时器回调链的未处理 Promise 拒绝目前无法由宿主统一捕获。
