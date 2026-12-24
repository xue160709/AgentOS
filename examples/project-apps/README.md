# 把一个目录变成 AgentOS 项目首页

从仓库根目录运行以下命令。需要带内置 SQLite 的 Node.js 22.18 或更新版本。脚本拒绝覆盖已存在的目录。

~~~sh
node examples/project-apps/prepare.mjs "$HOME/AgentOS-示例项目" --all
~~~

[六个项目的导入与试用步骤](使用说明.md)。默认生成运行日历、日报、写作三套完整项目。`--all` 还包含三套经 AgentOS 独立开发窗口、agy CLI 和 `gemini-4-neon-high` 实际生成的页面，保留模型写出的清单和客户端源码。`--basic` 建立三套基础 API 回归样例，使用不同的应用 ID。

| 项目 | 清单权限 | 入口和数据 |
|---|---|---|
| 运行日历 | `reading` | `<Reader page="calendar" />`。月历、阶段、用量、交付、当日选读和原件。|
| 日报 | `reading` | `<Reader page="reports" />`。已收录报告、原稿、历史期次、核对、素材、笔记与引用。|
| 写作 | `reading`、`writing` | `<Writing />`。文稿库、Markdown 块编辑、恢复、引用回查、导出与发布流程。|
| 阳台植物浇水、厨房库存、读书摘录卡片 | 无额外权限 | 标准组件与 `storage`。|

前三个项目各自带有 30 天、5 栏、149 份 Markdown、运行记录、SQLite 阅读索引、交付回执及判断版本。合成资料仅用于演示，阅读服务不自动拉取或生成上游数据。宿主内置了从 IntelligentOS-APP 移植的页面与只读查询器，见 [集成说明](../../integrations/intelligent-pages/README.md) 和 [许可](../../integrations/intelligent-pages/LICENSE)。

## 开发自己的首页

1. 选「用 AI 创建界面」。新应用源码在初始主目录的 `.agentos/`。已有旧版 Runtime 占用该路径时使用 `.agentos-home/`，不会覆盖旧工程。
2. 在独立开发窗描述需求，或自己改 `client/App.tsx`。指定默认导出一个 React 函数组件，按 `agentos.d.ts` 查组件和 SDK。当前支持相对导入前端 TypeScript 文件，无需安装模板依赖。
3. 点「结束修改」。宿主检查类型、导入和组件规则。需要授权时，逐项核对来源、权限、目录和版本。首次渲染成功后替换上版。修改报错时保留源码和可用页面，修好后再次结束修改或选择「从源码更新」。
4. 点项目名称返回应用，点项目行的 ＋ 直接进入空对话。项目设置可切主目录、恢复上一版、停止运行、撤销授权或解除绑定。切换主目录不会移动应用源码。解除绑定保留源文件和用户数据。

## 代码边界

- 前端只能从 `react`、`@agentos/ui`、`@agentos/sdk` 和 `client/` 内相对路径导入。原生组件库与宿主共用主题。聊天的 HTML 插图不能用于项目应用。
- `project.get()` 取得当前项目、文件夹 ID、权限、语言和主题。`storage` 保存该应用自己的小型 JSON 记录。读取项目文件要在 `agentos.json` 申请对应权限，连接的目录一律用稳定 ID 加相对路径。操作示例见 [文件编辑示例](basic/writing/client/App.tsx) 和 [SQL 查询示例](basic/calendar/client/App.tsx)。
- `database.query` 只读。`database.updateCell` 另需 `sqlite.write`，只允许按 rowid 更改普通表的一个非主键字段，原值匹配后逐次确认并备份。`tasks` 可查询模型和项目技能，逐次确认后运行纯文本任务。离开页面取消未完成任务。
- 只有明确需要完整系统权限时才添加 `node` 和 `server/index.ts`。后端默认导出 `async function handle(method: string, input: unknown)`，前端用 `server.call` 访问。后端具备当前系统用户的权限，可以访问项目外文件和网络。只向已审查的版本授权。可选依赖须提供 `server/package.json` 和匹配的 npm v2/v3 锁文件，禁用生命周期脚本。
- 本地导入把所选目录作为开发源码。版本快照和应用数据按项目及应用 ID 隔离，存放在宿主用户数据的 `project-apps/` 子目录。回退只换代码，不覆盖源码与当前数据。后端版本切换前备份应用数据。若数据库结构不兼容，先停止应用，保留当前数据副本，再从版本提示中的 `backups/` 恢复。外部数据库单元格修改前的备份位于 `data/db-backups/`。
