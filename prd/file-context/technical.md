# 本地文件上下文技术文档

## 资料库读写与索引

[类型约定](../../src/library-contract.ts)连接[资料库页面](../../src/components/library/LibraryPage.tsx)和[主进程接口](../../electron/library/ipc.ts)。只接受主窗口已登记顶层页面，文件选择器、管理、预览和搜索均由主进程处理。独立的项目文件 API 仍按原项目根执行校验。

- [链接存储](../../electron/library/store.ts)在应用数据目录写入分组、来源路径、目录身份和权限。每次编辑先校验，再原子替换元数据。文件夹绑定根目录，单个文件绑定父目录，使编辑器的原子保存可以生效。读取前后复核身份与版本，跳过符号链接、硬链接、隐藏路径、敏感名和构建目录。
- [解析器](../../electron/library/reader.ts)只接收已复核的文件字节。支持 md、mdx、markdown、txt、text、rst、org、adoc、csv、tsv 和 pdf。PDF.js 在线程内只提取文字，保留空白页位置，使用本机字体表。解析失败、扫描件与内容截断区分处理。
- [本机索引](../../electron/library/indexer.ts)为每个文档版本生成词项位图。按文件名、短语、相邻汉字和稀有度筛选候选，借助原文确认实际命中。没有全文副本，位图不等于加密。目录发现上限为 10,000 份文档，最多 2,000 个来源和 256 个组。
- [服务](../../electron/library/service.ts)在首次使用后定期复查位置和版本，界面可主动刷新并重试失败文档。已连接来源约每 30 秒复查一次。首次发现、索引完成与权限修改会更新页面。项目授权按项目身份、创建时间、根目录与多目录集合核对。

查阅时的权限交集和工具生命周期见[聊天运行时](../chat-agent-runtime/technical.md)。

## 搜索范围与预览查找

`src/components/app-file-search.ts` 限制并行查询，按项目保留读取结果和失败状态。`electron/project-chat-runtime-services.ts` 从工作区解析有效项目路径，主进程对新旧聊天模式复用同一请求校验。打开结果时按项目和根文件夹定位，`preview-find.ts` 只在已加载的文本预览里定位正文，无跨项目正文索引。

## 代码入口

| 路径 | 作用 |
| --- | --- |
| `electron/project-content.ts` | 主进程项目文件树、搜索、预览、watch 和路径校验。 |
| `src/project-content.ts` | 渲染层 Project Content adapter 与搜索 session。 |
| `src/components/AppFileTreePane.tsx` | 文件树侧栏 UI。 |
| `src/components/ProjectFilePreviewOverlay.tsx` | 文件预览浮层。 |
| `src/components/AppSearchModal.tsx` | 项目/聊天/知识搜索入口；聊天历史分支通过 `window.desktop.searchChatHistory` 查询 History Search Index。 |
| `src/components/chat/Composer.tsx` | `@` 文件提及和附件入口。 |
| `electron/main.ts` | 文件相关 IPC handler 与附件读取。 |
| `electron/project-content.test.mjs` | Project Content 单元测试。 |

## 数据结构

- `FileTreeNode` / `FileTreeResult`：项目文件树节点与读取结果。
- `ProjectFilePreviewResult`：markdown/json/text/image 预览结果。
- `ProjectFileSearchResult`：项目文件搜索结果。
- `ChatHistorySearchResult`：AppSearch 聊天历史搜索结果，由持久化模块的 History Search Index 返回。
- `ClaudeChatAttachment`：聊天附件元数据、文本正文或图片 base64。
- `ProjectContextEntry`：Context 面板条目。

## 输入框文件引用

`use-composer-mentions.ts` 按当前窗口绑定的 ChatBridge 搜索相对路径。项目窗口通过 `readProjectAttachments` 读取，Runtime 通过 `readAttachments` 读取。主进程先确认真实路径仍在指定根目录内，才允许把支持的源码文件转换为文本附件。该扩展不适用于通用文件选择器。文本包含相对路径，图片仍按模型能力检查。单次最多 8 项，共 24 MiB，每份文本最多 512 KiB，单张图片最多 5 MiB。

## 调用链路

```text
文件树/预览/普通附件
  -> src/project-content.ts 或 ChatPage
  -> window.desktop.* file APIs
  -> electron/main.ts
  -> electron/project-content.ts / readChatAttachments
  -> 安全校验后返回 UI
```

```text
AppSearch 聊天历史搜索
  -> AppSearchModal
  -> window.desktop.searchChatHistory
  -> electron/main.ts
  -> ChatWorkspaceStore.searchChatHistory
  -> History Search Index / JSON rollout fallback
```

## 日志与调试

- 文件读取失败返回用户可见 message；不要输出完整隐私文件内容。
- 路径逃逸、超限、非支持类型应通过 structured result 表达，不抛到 UI 崩溃。

## 测试与验收

- 自动测试：`electron/project-content.test.mjs`。
- 覆盖点：adapter 路由、desktop 不可用 fallback、搜索竞态、watch 生命周期、路径逃逸、忽略目录、预览与搜索。
- 聊天历史搜索索引覆盖在 `electron/chat-workspace-store.test.mjs`，不属于 Project Content 文件路径安全测试。
- 验收契约：`prd/file-context/acceptance.md`。

## 边界情况

- 预览必须限制在项目根内。
- 文本预览上限为 5MB；图片读取常量和用户可见错误文案均按 5MB 对齐。
- 搜索最多读取 5000 条、返回 24 条，深度上限 10。
- AppSearch 的聊天历史搜索不读取项目文件树；索引损坏时应降级到工作区 JSON/rollout 扫描。
- watch 会过滤忽略目录并防抖推送。

## TODO 对应项

- `TODO.md §14`：补全页面点击式 E2E 与真实附件 UI 回归证据。

## 最近同步

- commit：`27851a1fcbd8e8a85b0892d8a5d30db5a17acc5f`
- 日期：`2026-06-24`
- 变化摘要：同步全量 `project-verify` 与交互流程复查结果；file-context acceptance 已通过，5MB 图片文案/常量已对齐。
- 待确认：全页面点击式 E2E 和真实附件 UI 回归证据仍可补充。
