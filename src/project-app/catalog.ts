/** This file is shipped with the host. User code cannot replace its declarations. */
export const projectAppTypes = `declare module '@agentos/sdk' {
  export type Folder = { id: string; name: string; path: string; primary: boolean; available: boolean }
  export type Project = { name: string; folders: Folder[]; permissions: string[]; locale: 'zh' | 'en'; theme: 'light' | 'dark' }
  export type Entry = { name: string; path: string; directory: boolean; size: number; mtime: number }
  export type Task = { id: string; state: 'running' | 'completed' | 'failed' | 'cancelled'; text: string }
  export const project: { get(): Promise<Project> }
  export const files: {
    list(folderId: string, path?: string): Promise<Entry[]>
    readText(folderId: string, path: string): Promise<string>
    writeText(folderId: string, path: string, content: string, expected?: string): Promise<void>
  }
  export type Cell = string | number | null
  export const database: {
    query<T = Record<string, unknown>>(folderId: string, path: string, select: string): Promise<T[]>
    updateCell(folderId: string, path: string, table: string, rowId: number, column: string, value: Cell, expected: Cell): Promise<void>
  }
  export const storage: {
    get<T = unknown>(key: string): Promise<T | null>
    set(key: string, value: unknown): Promise<void>
  }
  export const tasks: {
    capabilities(): Promise<{ skills: { command: string; description: string }[]; models: string[] }>
    run(text: string, skill?: string): Promise<Task>
    get(id: string): Promise<Task>
    cancel(id: string): Promise<Task>
  }
  export const server: { call<T = unknown>(method: string, input?: unknown): Promise<T> }
}
declare module '@agentos/ui' {
  import type { ReactNode, ComponentType } from 'react'
  type Content = { children?: ReactNode }
  type Item = string | { value: string; label: string }
  export const Page: ComponentType<Content & { title: string; subtitle?: string; actions?: ReactNode }>
  export const Section: ComponentType<Content & { title?: string; actions?: ReactNode }>
  export const Row: ComponentType<Content>
  export const Stack: ComponentType<Content>
  export const Grid: ComponentType<Content & { columns?: 2 | 3 | 4 }>
  export const Split: ComponentType<{ left: ReactNode; right: ReactNode }>
  export const Stat: ComponentType<{ label: string; value: ReactNode; note?: string }>
  export const Text: ComponentType<Content & { tone?: 'muted' | 'danger' | 'accent'; strong?: boolean }>
  export const Badge: ComponentType<Content>
  export const Button: ComponentType<Content & { onClick: () => void; variant?: 'primary' | 'quiet' | 'danger'; disabled?: boolean; label?: string }>
  export const Input: ComponentType<{ value: string; onChange: (value: string) => void; placeholder?: string; label?: string; type?: 'text' | 'date' | 'search' | 'number' | 'month' }>
  export const Editor: ComponentType<{ value: string; onChange: (value: string) => void; label: string; placeholder?: string }>
  export const Select: ComponentType<{ label: string; value: string; options: Item[]; onChange: (value: string) => void }>
  export const Tabs: ComponentType<{ value: string; options: Item[]; onChange: (value: string) => void }>
  export const ListItem: ComponentType<Content & { title: string; subtitle?: string; selected?: boolean; onClick?: () => void; trailing?: ReactNode }>
  export const Table: ComponentType<{ columns: string[]; rows: ReactNode[][] }>
  export const Modal: ComponentType<Content & { title: string; onClose: () => void }>
  export const Icon: ComponentType<{ name: 'add' | 'search' | 'back' | 'next' | 'check' | 'refresh' | 'edit' }>
  export const Notice: ComponentType<Content & { tone?: 'danger' | 'muted' }>
  export const Empty: ComponentType<Content>
  export const Loading: ComponentType<Content>
  export const Markdown: ComponentType<{ text: string }>
  export const Progress: ComponentType<{ value: number; max: number; label: string }>
  /** Host-provided edition, daily reports and archive. Requires reading. */
  export const Reader: ComponentType<{ page: 'calendar' | 'reports'; initialUrl?: string }>
  /** Native Markdown library and editor. Requires writing. Add reading to open references. */
  export const Writing: ComponentType<{ initialUrl?: string }>
  export const Calendar: ComponentType<{ month: string; value: string; counts: Record<string, number>; onChange: (day: string) => void }>
}`

export const builderGuide = `---
name: agentos-app-builder
description: Create a native AgentOS project home inside the current application folder.
---

# 项目应用开发
只编辑当前应用。先读 agentos.json、agentos.d.ts 和 client/App.tsx。agentos.d.ts 是可查询的真实组件和 SDK 清单，按需搜索组件名或方法名，禁止猜测。使用 React + TypeScript，client/App.tsx 默认导出一个函数组件。可以用相对导入拆分 client/ 下 .ts/.tsx 文件。仅从 react、@agentos/ui 和 @agentos/sdk 导入，不要引用其他 UI 库、DOM 或样式文件，不写 HTML、CSS、style、className。宿主负责主题、编译、运行和发布，不要执行 npm、构建、启动服务或修改宿主、上级目录、声明文件。

页面由 AgentOS 主窗口直接渲染。组件逻辑运行在独立的 QuickJS 环境，可用 React Hooks、标准 JavaScript、Date、Promise 和定时器。不要调用浏览器、Node、Intl、URL 或网络全局变量。文件、数据和任务一律通过 SDK；不要在页面顶部放浏览器式前进、后退或刷新。Page 的 actions 位于页尾，放辅助操作。保存、新建和筛选放入相关 Section。数据加载失败时在原位置提供重试。

复用 Page / Section / Stack / Row / Grid / Split 组织布局。Button 带文字，Input 必须有 label 或 placeholder，Select / Tabs 的 onChange 接收值本身。只用声明中的属性。所有异步请求处理加载、错误、无数据和重试。优先使用真实文件。用户明确要求示例时标注样例，禁止伪造业务数据。无所需能力时说明缺口。

应用内偏好用 storage.get/set。project.get() 给出 folders，每项有 id、name、primary 和 available。通过稳定 id 和相对路径访问，files.read 允许 files.list/readText，files.write 请求用户许可，写已有文件必须把已读原文作为 expected。sqlite.read 仅允许 database.query 单句 SELECT。sqlite.write 只支持 database.updateCell 修改一个已有单元格，须读出 rowid 和旧值，每次需用户确认并自动备份。tasks 允许按用户操作列出可用项、运行和取消任务。需要的权限才写入 agentos.json 的 permissions。不得自行索取密钥或授权。仅用户明确需要后端时增加 node 权限与 server/index.ts，默认导出 async function handle(method: string, input: unknown) 返回可 JSON 化的数据，宿主另行确认。后端可以读取 process.env.AGENTOS_DATA_DIR 和 JSON.parse(process.env.AGENTOS_FOLDERS || '[]')。有外部依赖时提供 server/package.json 和匹配的 package-lock.json，安装由宿主管理。

需要阅读站完整界面时，申请 reading 权限，直接返回 <Reader page="calendar" /> 或 <Reader page="reports" />。日历使用运行统计，日报支持各栏最新、按期翻阅和本地原稿。这两个内置业务组件只读已授权的资料目录。需要原生块编辑器时，申请 writing 权限返回 <Writing />，若需查阅引用再申请 reading 权限。完整页面组件应当单独作为应用根组件，无需 Page 或自定义样式。不可为这些页面额外添加 node 或文件写入权限，不可将阅读资料目录变成写作输出目录。

以页面可直接使用为目标。完成后简短说明改动和验证限制，结束修改时宿主自动构建。`

export const starterApp = `import { useEffect, useState } from 'react'
import { Page, Section, ListItem, Text, Notice } from '@agentos/ui'
import { project, type Project } from '@agentos/sdk'

export default function App() {
  const [info, setInfo] = useState<Project>()
  const [error, setError] = useState('')
  useEffect(() => { project.get().then(setInfo).catch(e => setError(String(e))) }, [])
  const en = info?.locale === 'en'
  return <Page title={info?.name || 'AgentOS'} subtitle={en ? 'Project home' : '项目首页'}>
    {error && <Notice tone="danger">{error}</Notice>}
    <Section title={en ? 'Folders' : '文件夹'}>
      {info?.folders.map(folder => <ListItem key={folder.id} title={folder.name} subtitle={folder.path}
        trailing={folder.primary ? (en ? 'Primary' : '主文件夹') : null} />)}
    </Section>
    <Text tone="muted">{en ? 'Choose Develop interface from the project menu to customize this page.' : '在项目菜单中选择「开发界面」，告诉 AI 你想在这里做什么。'}</Text>
  </Page>
}`


/** The builder is provided by the host. Do not discover or execute ancestor and user skills in an app edit. */
export function projectAppCatalog(rootPath: string): import('../claude-chat-types').AgentContextCatalog {
  const name = 'agentos-app-builder'
  const relativePath = '.agents/skills/' + name + '/SKILL.md'
  return { ok: true, rootPath, agents: [], instructionFiles: [], skills: [{
    name, title: '/' + name, command: name, description: '用 AgentOS 原生组件和 TypeScript 开发项目首页',
    kind: 'skill', scope: 'project', source: 'agents', native: false, relativePath,
    argumentHint: '', path: rootPath + '/' + relativePath,
  }] }
}
