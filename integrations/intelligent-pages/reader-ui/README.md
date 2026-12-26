# 19 个原生阅读栏目

`index.tsx` 默认导出 `ReaderUI`。宿主提供 `page="calendar"` 或 `page="reports"`、会话绑定的 `call` 和可选的 `initialUrl`。与写作页共用一次挂载时传入同一份 `PageSession`，并且仅在能打开写作页时传 `writingAvailable`。独立挂载时可传普通调用函数，组件会创建和释放自己的会话。

## 页面范围

| 入口 | 内容 |
| --- | --- |
| `/runs?day=YYYY-MM-DD` | 单月历、八种指标、运行阶段、任务、用量、失败站点与交付 |
| `/today`、`/research`、`/decisions` | 当期选读与证据、研究历史、问题与判断、参与草稿、本机决定和撤销 |
| `/attention`、`/novelty`、`/discovery` | 实体档案、关注来源、发现日历、专题引句和问题版本 |
| `/library/quote`、`/library/note`、`/library/trend`、`/library/future` | 金句、笔记、趋势、未来。可从当前筛选进入文章和相邻材料 |
| `/library/need`、`/library/opportunity`、`/pitches` | 需求与证据、机会及关联材料、选题决定与备料 |
| `/worldState`、`/Ontology`、`/hci` | 时间序列、领域与设备、概念与标注、问题、论文与精读差异 |
| `/followers`、`/followers?post=<发布编号>` | 项目内粉丝记录、导入与导出、反馈及关联的写作文稿 |
| `/status`、`/library/all` | 收录与更新、方向与原件核对、全部资料检索 |
| `/?day=YYYY-MM-DD` | 当日选读、主线、已核情报和当日底稿 |
| `/research?view=methods&day=YYYY-MM-DD` | 采集到交付的记录、晨检、版本及已有的资源测量 |
| `/research/B-YYYY-MM-DD-N` | 已核情报段落、当时判断、问题进度及返回日报的锚点 |
| `/research/judgment-<id>?entry=<情报编号>` | 本条情报引用的判断，不带 `v` 查最新版，带 `v` 核对引用版本 |
| `/research/q-<日期>-<编号>?entry=<情报编号>` | 本条情报关联的待查问题、核对条件和历次进展 |
| `/library/report` | 各栏最新、按期翻阅及本地原稿 |
| `/library/thread` | 主线检索与按日查看 |
| `/read/<id>`、`/original/<id>` | 报告、关联资料、历史摘录和已登记原件 |
| `/desk?view=saved` | 当前项目的收藏、笔记、编辑与导出 Markdown |
| `/desk?view=links` | 素材列表、手动关联、使用记录与失效条目复核 |

各页使用 [只读阅读服务](../reader-service/README.md)。只选中原稿目录时默认打开本地原稿。重新读取只更新当前项目的阅读结果。选中原件时会核对登记标识和完整摘要，指定行号时还会核对行号范围。

收藏、笔记和手动关联默认保存在项目存储。开启[资料与书桌关联](../README.md)后，已关联的项目可共用书桌。书桌中的“送到写作”先核对资料版本，再由宿主确认摘录内容。此操作不传送个人笔记或关联理由。在文章页用“加入待引用”可发送选中文字，未选择文字时取开头最多 2000 个字符。外部链接交给宿主确认。Markdown 中的图片只显示替代文字。阅读页不加载远程内容。

## 开发自检

运行 `node scripts/project-app/reader-journeys.cjs`，可在临时 Electron 窗口里操作宽窄两种布局。默认使用合成资料，校验实际的点击命中、表单状态、证据、详情返回和窄屏位置。通过参数传入栏目名可单独复跑，例如 `node scripts/project-app/reader-journeys.cjs today reports`。

在仓库根目录执行 `node --test integrations/intelligent-pages/reader-ui/render.test.mjs`。测试用合成资料创建临时目录，调用真实只读服务与 React 路由，覆盖详情往返、只选子目录、Markdown 安全显示、会话切换、书桌素材、摘录转送及判断和问题的关联范围。测试结束会删除临时目录。渲染测试不启动桌面应用，剪贴板、外链确认和原生界面交互需由宿主集成测试覆盖。

## 来源

按 IntelligentOS-APP 中的 `agentos/ui`、`agentos/shared` 与 `agentos/runtime` 裁剪和适配。保留 [MIT 许可](LICENSE.IntelligentOS)。
