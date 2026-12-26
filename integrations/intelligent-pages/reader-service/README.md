# 项目阅读服务

宿主使用 Node.js 22.13 或更高版本运行打包后的 `reader-worker.cjs`。默认读取项目选中的资料。经用户确认的合集还可按阅读、知识库、HCI 图谱、问题库分别查证。入口由宿主根据授权确定，查询参数不能指定磁盘路径。

## 资料与范围

| 路径 | 用途 |
| --- | --- |
| `runs/schedule/run-stats.sqlite` | 运行日历。按北京时间生成日期，保留缺报、补齐、未核时和无记录的区别。 |
| `learningOS/personal/weread/阅读站.sqlite` | 已收录报告、主线、分组与期次、专题卡、原件登记和引用核对。 |
| `learningOS/personal/weread/选题库/索引.sqlite` | 报告引用的历史资料。按 `record-数字` 读取摘要、作者、标签、引文和来源。 |
| `daily-reports/` | 本地原稿与交付投影。仅展示实际发现的期次，不将原稿自动标成已收录。 |
| `runs/delivery/`、`runs/schedule/`、`runs/pipeline/` | 发布回执、晨检与流水线记录。发布版本、内容指纹以及主线引用的依赖全部一致时才显示已核对。 |
| `cortexOS` 中的 `index.json`、`cortexOS/judgments/<id>/versions/<8位版本>.json`、`cortexOS/pending/<id>.json` | 仅从已核对的情报条目追踪当时引用的判断、当前索引版及待查问题进度。 |
| `raw/`、`wiki/sources/`、`researchOS/sources/` | 只按已登记来源核对文件摘要。打开原件时还要满足来源类别、注册路径及可选行号的限制。 |
| `data/atlas.sqlite` 或 `new-hci/data/atlas.sqlite` | 可选的本地论文索引。按唯一 DOI 和已保存的元数据核对。 |
| `worldOS/library/library.sqlite` | 知识动态与标注。与本体资料分别授权。 |
| `World-State` 中的 `domains.json`、`Core-Ontology/dist/ontology_unified.sqlite`、`reports/v7-library/db/catalog.sqlite` | 世界状态、概念与精读资料。缺一种来源时保留其余可核对的证据。 |
| `db/hci_questions.db` | 本地问题库。可使用图谱目录内的库，或通过项目设置另行授权独立目录。 |

可直接选择 `runs` 或 `daily-reports` 子目录。子目录模式不会查找上级或其他资料库。只选原稿时由调用方根据 `data.stats().localOnly` 打开原稿页。书桌支持核对读物、论文、研究判断和问题等多种来源。缺少权限、版本或精确证据时不以相近记录代替。原版的档案编写、外部研究服务、版本同步和 Git 命令未接入此服务。

## 只读边界

- `AGENTOS_READER_ROOT` 由宿主提供，必须为规范化绝对路径。没有默认目录。消息不能指定或切换根路径。
- 只接受固定查询方法。读取目录逐层检查，拒绝链接和路径穿越。已收录报告通过注册的摘要标识选择原件，禁止直接按外部传入的文件路径打开。
- 普通 SQLite 使用 `immutable=1` 和只读连接，避免生成辅助文件。若存在活动 WAL，宿主先将主库和 WAL 一起复制到独立目录，再通过 `AGENTOS_READER_SNAPSHOT_ROOT` 传入位置。服务按 `source.json` 中的来源元数据核对两份文件，只在副本上打开 WAL。缺少副本或副本已失效时返回 503，避免使用旧数据。
- 数据更新时重试整个批次，包括在摘要与详情之间被替换或新出现的 JSON 记录。每批最多检查 1,024 个 JSON 文件，累计读取上限 64 MiB。每期情报最多追踪 512 条关联，单个问题最多读取 4,096 个事件和 4,096 个轮次。超限时返回 413，避免将截断的结果当成完整进度。资料目录中不会生成索引或结果缓存。

## 调用与测试

`worker.mjs` 接收每行一个 JSON 请求。`readerStatus` 不带参数。`readerQuery` 的参数是单个查询对象或包含 1 至 32 项的 `batch` 对象。响应沿用 `ReaderQueryResponse` 的 `wire` 和 `wires`，由 structured-wire 保留 Map、日期、未定义值和重复引用。

```json
{"id":1,"method":"readerStatus","args":[]}
{"id":2,"method":"readerQuery","args":[{"method":"runs.calendar"}]}
{"id":3,"method":"readerQuery","args":[{"batch":[{"method":"data.latestReports"},{"method":"data.browse","args":["report",{"group":"技术日报"}]}]}]}
```

情报追踪先调用 `research.dailyEntries(day)`。用返回的条目 ID 调用 `research.judgment(id, version, entryId)` 查看引用版，传入 `null` 查看当前索引版。`research.question(id, entryId)` 展示关联问题、核对条件、未解决的分项与按时间排序的进展。缺少当时版本时保留最新版入口，绝不拿最新版填充历史。未关联、索引冲突、回执失效或资料私密时返回空结果。问题的原始查询、内部文件路径和证据原文不会传给页面。

在仓库根目录运行 `node --test integrations/intelligent-pages/reader-service/worker.test.mjs`。测试只创建临时合成资料，并包含打包后的受限进程、发布回执失效、原件核对、引用变化和活库副本校验。

## 来源

根据本地 IntelligentOS-APP 的 `agentos/worker/queries.js`、`agentos/runtime/structured-wire.js`、`agentos/shared/` 与 `agentos/data/` 中的报告、运行、关联阅读和发布核对代码适配。保留 [MIT 许可](LICENSE)。
