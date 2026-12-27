import {
  defineAction,
  type RuntimeSchema,
} from '@xue160709/omni-ui-react'

// 仅这些公开字段可出现在 Bridge 的确认摘要中。归档的 threadId 由当前对象绑定。
export const confirmationKeys = {
  'model.switch': ['modelName'],
  'skill.run': ['skillName'],
  'mcp.toggle': ['serverName', 'enabled'],
} as const

type EmptyParams = Record<string, never>

export type AppNavigateParams = {
  view: 'home' | 'docs' | 'library' | 'memory'
}

export type ProjectSwitchParams = {
  projectId?: string
}

export type ProjectPinParams = {
  projectId?: string
  pinned: boolean
}

export type SettingsOpenParams = {
  category?: string
}

export type SettingsDescribeParams = {
  topic?: 'current' | 'models' | 'search' | 'mcp' | 'controls'
}

export type SearchOpenParams = {
  scope?: string
  query?: string
}

export type SidebarSetParams = {
  collapsed: boolean
}

export type SidePanelOpenParams = {
  panel?: string
  open?: boolean
}

export type AgentStatusOpenParams = {
  refresh?: boolean
}

export type SkillRunParams = {
  skillName: string
}

export type ComposerTextParams = {
  text: string
}

export type OptionalComposerTextParams = {
  text?: string
}

export type SystemOpenAppParams = {
  appName: string
}

export type SystemOpenUrlParams = {
  url: string
}

export type ModelSwitchParams = {
  modelName: string
}

export type McpToggleParams = {
  serverName: string
  enabled: boolean
}

export type ThreadArchiveParams = {
  threadId?: string
}

export type ThreadPinParams = {
  threadId?: string
  pinned: boolean
}

export type ThreadSwitchParams = {
  threadId?: string
}

export type TaskCardRefreshParams = {
  taskCardId?: string
}

export const emptyParamsSchema: RuntimeSchema<EmptyParams> = {
  safeParse(input) {
    return isRecord(input) ? { success: true, data: {} } : { success: false, error: 'params must be an object' }
  },
}

const appNavigateParamsSchema: RuntimeSchema<AppNavigateParams> = {
  safeParse(input) {
    if (!isRecord(input)) return { success: false, error: 'params must be an object' }
    return input.view === 'home' || input.view === 'docs' || input.view === 'library' || input.view === 'memory'
      ? { success: true, data: { view: input.view } }
      : { success: false, error: 'unknown navigation view' }
  },
}

const projectSwitchParamsSchema: RuntimeSchema<ProjectSwitchParams> = {
  safeParse(input) {
    if (!isRecord(input)) return { success: false, error: 'params must be an object' }
    const projectId = readString(input.projectId)
    return { success: true, data: projectId ? { projectId } : {} }
  },
}

const projectPinParamsSchema: RuntimeSchema<ProjectPinParams> = {
  safeParse(input) {
    if (!isRecord(input)) return { success: false, error: 'params must be an object' }
    const projectId = readString(input.projectId)
    if (typeof input.pinned !== 'boolean') return { success: false, error: 'pinned must be boolean' }
    return { success: true, data: { ...(projectId ? { projectId } : {}), pinned: input.pinned } }
  },
}

const settingsOpenParamsSchema: RuntimeSchema<SettingsOpenParams> = {
  safeParse(input) {
    if (!isRecord(input)) return { success: false, error: 'params must be an object' }
    const category = readString(input.category)
    if (input.category !== undefined && !['general', 'search', 'mcp', 'skills', 'updates', 'agent', 'website-bindings', 'developer'].includes(category)) {
      return { success: false, error: 'unknown settings category' }
    }
    return { success: true, data: category ? { category } : {} }
  },
}

const settingsDescribeParamsSchema: RuntimeSchema<SettingsDescribeParams> = {
  safeParse(input) {
    if (!isRecord(input)) return { success: false, error: 'params must be an object' }
    const topic = readString(input.topic)
    if (!topic) return { success: true, data: {} }
    if (topic === 'current' || topic === 'models' || topic === 'search' || topic === 'mcp' || topic === 'controls') {
      return { success: true, data: { topic } }
    }
    return { success: false, error: 'topic must be current, models, search, mcp, or controls' }
  },
}

const searchOpenParamsSchema: RuntimeSchema<SearchOpenParams> = {
  safeParse(input) {
    if (!isRecord(input)) return { success: false, error: 'params must be an object' }
    const scope = readString(input.scope)
    if (input.scope !== undefined && !['all', 'chats', 'files', 'memory', 'messages', 'skills', 'tasks'].includes(scope)) {
      return { success: false, error: 'unknown search scope' }
    }
    const query = typeof input.query === 'string' ? input.query : ''
    if (input.query !== undefined && (!query.trim() || query.length > 512)) return { success: false, error: 'invalid search query' }
    return { success: true, data: { ...(scope ? { scope } : {}), ...(query ? { query } : {}) } }
  },
}

const sidebarSetParamsSchema: RuntimeSchema<SidebarSetParams> = {
  safeParse(input) {
    if (!isRecord(input)) return { success: false, error: 'params must be an object' }
    if (typeof input.collapsed !== 'boolean') return { success: false, error: 'collapsed must be boolean' }
    return { success: true, data: { collapsed: input.collapsed } }
  },
}

const sidePanelOpenParamsSchema: RuntimeSchema<SidePanelOpenParams> = {
  safeParse(input) {
    if (!isRecord(input)) return { success: false, error: 'params must be an object' }
    if (input.open !== undefined && typeof input.open !== 'boolean') return { success: false, error: 'open must be boolean' }
    if (input.panel !== undefined && input.panel !== 'files') return { success: false, error: 'unknown panel' }
    const panel = readString(input.panel)
    return { success: true, data: { panel: panel || 'files', open: input.open !== false } }
  },
}

const agentStatusOpenParamsSchema: RuntimeSchema<AgentStatusOpenParams> = {
  safeParse(input) {
    if (!isRecord(input)) return { success: false, error: 'params must be an object' }
    if (input.refresh !== undefined && typeof input.refresh !== 'boolean') return { success: false, error: 'refresh must be boolean' }
    return { success: true, data: { refresh: input.refresh === true } }
  },
}

const skillRunParamsSchema: RuntimeSchema<SkillRunParams> = {
  safeParse(input) {
    if (!isRecord(input)) return { success: false, error: 'params must be an object' }
    const skillName = readString(input.skillName)
    return skillName
      ? { success: true, data: { skillName } }
      : { success: false, error: 'skillName must be a non-empty string' }
  },
}

const composerTextParamsSchema: RuntimeSchema<ComposerTextParams> = {
  safeParse(input) {
    if (!isRecord(input)) return { success: false, error: 'params must be an object' }
    const text = readString(input.text)
    return text
      ? { success: true, data: { text } }
      : { success: false, error: 'text must be a non-empty string' }
  },
}

const optionalComposerTextParamsSchema: RuntimeSchema<OptionalComposerTextParams> = {
  safeParse(input) {
    if (!isRecord(input)) return { success: false, error: 'params must be an object' }
    const text = readString(input.text)
    if (input.text !== undefined && !text) return { success: false, error: 'text must be a non-empty string' }
    return { success: true, data: text ? { text } : {} }
  },
}

const systemOpenAppParamsSchema: RuntimeSchema<SystemOpenAppParams> = {
  safeParse(input) {
    if (!isRecord(input)) return { success: false, error: 'params must be an object' }
    const appName = readString(input.appName)
    return appName
      ? { success: true, data: { appName } }
      : { success: false, error: 'appName must be a non-empty string' }
  },
}

const systemOpenUrlParamsSchema: RuntimeSchema<SystemOpenUrlParams> = {
  safeParse(input) {
    if (!isRecord(input)) return { success: false, error: 'params must be an object' }
    const url = readString(input.url)
    return url
      ? { success: true, data: { url } }
      : { success: false, error: 'url must be a non-empty string' }
  },
}

const modelSwitchParamsSchema: RuntimeSchema<ModelSwitchParams> = {
  safeParse(input) {
    if (!isRecord(input)) return { success: false, error: 'params must be an object' }
    const modelName = readString(input.modelName)
    return modelName
      ? { success: true, data: { modelName } }
      : { success: false, error: 'modelName must be a non-empty string' }
  },
}

const mcpToggleParamsSchema: RuntimeSchema<McpToggleParams> = {
  safeParse(input) {
    if (!isRecord(input)) return { success: false, error: 'params must be an object' }
    const serverName = readString(input.serverName)
    if (typeof input.enabled !== 'boolean') return { success: false, error: 'enabled must be boolean' }
    return serverName
      ? { success: true, data: { serverName, enabled: input.enabled } }
      : { success: false, error: 'serverName must be a non-empty string' }
  },
}

const threadArchiveParamsSchema: RuntimeSchema<ThreadArchiveParams> = {
  safeParse(input) {
    if (!isRecord(input)) return { success: false, error: 'params must be an object' }
    const threadId = readString(input.threadId)
    return { success: true, data: threadId ? { threadId } : {} }
  },
}

const threadPinParamsSchema: RuntimeSchema<ThreadPinParams> = {
  safeParse(input) {
    if (!isRecord(input)) return { success: false, error: 'params must be an object' }
    const threadId = readString(input.threadId)
    if (typeof input.pinned !== 'boolean') return { success: false, error: 'pinned must be boolean' }
    return { success: true, data: { ...(threadId ? { threadId } : {}), pinned: input.pinned } }
  },
}

const threadSwitchParamsSchema: RuntimeSchema<ThreadSwitchParams> = {
  safeParse(input) {
    if (!isRecord(input)) return { success: false, error: 'params must be an object' }
    const threadId = readString(input.threadId)
    return { success: true, data: threadId ? { threadId } : {} }
  },
}

const taskCardRefreshParamsSchema: RuntimeSchema<TaskCardRefreshParams> = {
  safeParse(input) {
    if (!isRecord(input)) return { success: false, error: 'params must be an object' }
    const taskCardId = readString(input.taskCardId)
    return { success: true, data: taskCardId ? { taskCardId } : {} }
  },
}

export const appNavigateAction = defineAction<AppNavigateParams>({
  id: 'app.navigate',
  title: '打开页面',
  description: '切换到首页、文档、资料库或记忆。',
  attachTo: { role: 'page' },
  executeScope: 'page',
  risk: 'low',
  modelCallable: true,
  voiceCallable: true,
  paramsSchema: appNavigateParamsSchema,
})

export const projectSwitchAction = defineAction<ProjectSwitchParams>({
  id: 'project.switch',
  title: '切换项目',
  description: '切换到目标项目首页。',
  attachTo: { entityType: 'project' },
  availableWhen: ({ target }) => !target.state?.sensitive,
  executeScope: 'object',
  risk: 'low',
  modelCallable: true,
  voiceCallable: true,
  paramsSchema: projectSwitchParamsSchema,
  paramsFrom: ({ target }) => ({ projectId: target.entity?.id }),
})

export const projectPinAction = defineAction<ProjectPinParams>({
  id: 'project.pin',
  title: '置顶项目',
  description: '置顶或取消置顶指定项目。',
  attachTo: { entityType: 'project' },
  availableWhen: ({ target }) => !target.state?.sensitive,
  executeScope: 'object',
  risk: 'low',
  modelCallable: true,
  voiceCallable: true,
  paramsSchema: projectPinParamsSchema,
  paramsFrom: ({ target }) => ({ projectId: target.entity?.id }),
})

export const threadNewAction = defineAction<EmptyParams>({
  id: 'thread.new',
  title: '新建对话',
  description: '在当前项目创建一个新对话。',
  attachTo: { role: 'page' },
  executeScope: 'page',
  risk: 'low',
  modelCallable: true,
  voiceCallable: true,
  paramsSchema: emptyParamsSchema,
})

// 与设置侧栏的返回操作相同，只接受本地语音规则，不能由模型指定另一个项目。
export const settingsLeaveAction = defineAction<EmptyParams>({
  id: 'settings.leave',
  title: '返回应用',
  description: '退出设置，恢复当前项目、对话或已打开的页面。',
  attachTo: { role: 'page' },
  executeScope: 'app',
  risk: 'low',
  modelCallable: false,
  voiceCallable: true,
  availableWhen: ({ target }) => target.state?.activeViewId === 'settings',
  paramsSchema: emptyParamsSchema,
})

export const settingsOpenAction = defineAction<SettingsOpenParams>({
  id: 'settings.open',
  title: '打开设置',
  description: '打开全局设置或指定设置分类。',
  attachTo: { role: 'page' },
  executeScope: 'app',
  risk: 'low',
  modelCallable: true,
  voiceCallable: true,
  paramsSchema: settingsOpenParamsSchema,
})

export const settingsDescribeAction = defineAction<SettingsDescribeParams>({
  id: 'settings.describe',
  title: '读取设置页数据',
  description: '读取 AgentOS 的安全摘要，例如模型厂商数量、当前页面数据或 omni 控件接入统计。',
  attachTo: { role: 'page' },
  executeScope: 'page',
  risk: 'low',
  modelCallable: true,
  voiceCallable: true,
  paramsSchema: settingsDescribeParamsSchema,
})

export const searchOpenAction = defineAction<SearchOpenParams>({
  id: 'search.open',
  title: '打开搜索',
  description: '打开 AgentOS 全局搜索弹窗，可指定文件、对话、消息、记忆、技能或任务范围。',
  attachTo: { role: 'page' },
  executeScope: 'app',
  risk: 'low',
  modelCallable: true,
  voiceCallable: true,
  paramsSchema: searchOpenParamsSchema,
})

export const sidebarSetAction = defineAction<SidebarSetParams>({
  id: 'sidebar.set',
  title: '设置侧栏',
  description: '展开或收起主工作区侧栏。',
  attachTo: { role: 'page' },
  executeScope: 'app',
  risk: 'low',
  modelCallable: true,
  voiceCallable: true,
  paramsSchema: sidebarSetParamsSchema,
})

export const sidePanelOpenAction = defineAction<SidePanelOpenParams>({
  id: 'side-panel.open',
  title: '打开辅助面板',
  description: '打开或关闭工作区右侧辅助面板，例如文件树。',
  attachTo: { role: 'page' },
  executeScope: 'app',
  risk: 'low',
  modelCallable: true,
  voiceCallable: true,
  paramsSchema: sidePanelOpenParamsSchema,
})

export const agentStatusOpenAction = defineAction<AgentStatusOpenParams>({
  id: 'agent-status.open',
  title: '打开 Agent 状态',
  description: '打开 Agent 状态面板，可选择刷新状态。',
  attachTo: { role: 'page' },
  executeScope: 'app',
  risk: 'low',
  modelCallable: true,
  voiceCallable: true,
  paramsSchema: agentStatusOpenParamsSchema,
})

export const skillRunAction = defineAction<SkillRunParams>({
  id: 'skill.run',
  title: '运行项目技能',
  description: '运行当前项目中的指定 Skill。',
  attachTo: { role: 'page' },
  executeScope: 'task',
  risk: 'medium',
  modelCallable: true,
  voiceCallable: true,
  confirmation: { required: true, expiresInMs: 30_000 },
  stalePolicy: { mode: 'revalidate', stateKeys: ['activeProjectId', 'activeThreadId', 'activeViewId', 'settingsCategory'] },
  paramsSchema: skillRunParamsSchema,
})

export const composerSetTextAction = defineAction<ComposerTextParams>({
  id: 'composer.setText',
  title: '设置输入框文本',
  description: '把文本放入当前 Composer。',
  attachTo: { role: 'page' },
  executeScope: 'page',
  risk: 'low',
  modelCallable: true,
  voiceCallable: true,
  paramsSchema: composerTextParamsSchema,
})

export const composerSendAction = defineAction<OptionalComposerTextParams>({
  id: 'composer.send',
  title: '发送输入框',
  description: '发送当前输入框内容，或独立发送指定文本并保留草稿和附件。',
  attachTo: { role: 'page' },
  executeScope: 'page',
  risk: 'low',
  modelCallable: true,
  voiceCallable: true,
  paramsSchema: optionalComposerTextParamsSchema,
})

export const taskCardOpenAction = defineAction<TaskCardRefreshParams>({
  id: 'task-card.open',
  title: '打开任务卡',
  description: '在项目首页查看指定卡片。',
  attachTo: { entityType: 'task-card' },
  availableWhen: ({ snapshot, target }) => snapshot.page?.state?.activeViewId === 'home' &&
    target.state?.projectId === snapshot.page.state.activeProjectId && !target.state?.sensitive && !target.state?.disabled,
  stalePolicy: { mode: 'revalidate', stateKeys: ['projectId', 'slug', 'kind', 'index', 'disabled', 'sensitive'] },
  executeScope: 'object',
  risk: 'low',
  modelCallable: true,
  voiceCallable: true,
  paramsSchema: taskCardRefreshParamsSchema,
  paramsFrom: ({ target }) => ({ taskCardId: target.entity?.id }),
})

export const taskCardRefreshAction = defineAction<TaskCardRefreshParams>({
  id: 'task-card.refresh',
  title: '刷新任务卡',
  description: '刷新项目首页指定的任务卡。',
  attachTo: { entityType: 'task-card' },
  availableWhen: ({ snapshot, target }) => snapshot.page?.state?.activeViewId === 'home' &&
    target.state?.projectId === snapshot.page.state.activeProjectId && !target.state?.sensitive && !target.state?.disabled,
  stalePolicy: { mode: 'revalidate', stateKeys: ['projectId', 'slug', 'kind', 'index', 'disabled', 'sensitive'] },
  executeScope: 'object',
  risk: 'low',
  modelCallable: true,
  voiceCallable: true,
  paramsSchema: taskCardRefreshParamsSchema,
  paramsFrom: ({ target }) => ({ taskCardId: target.entity?.id }),
})

export const modelSwitchAction = defineAction<ModelSwitchParams>({
  id: 'model.switch',
  title: '切换模型',
  description: '切换当前对话或项目首页下一次请求使用的模型。',
  attachTo: { role: 'page' },
  executeScope: 'app',
  risk: 'medium',
  modelCallable: true,
  voiceCallable: true,
  confirmation: { required: true, expiresInMs: 30_000 },
  stalePolicy: { mode: 'revalidate', stateKeys: ['activeProjectId', 'activeThreadId', 'activeViewId', 'settingsCategory'] },
  paramsSchema: modelSwitchParamsSchema,
})

export const mcpToggleAction = defineAction<McpToggleParams>({
  id: 'mcp.toggle',
  title: '切换 MCP 服务',
  description: '切换当前项目的 MCP server 启用状态。',
  attachTo: { role: 'page' },
  executeScope: 'app',
  risk: 'medium',
  modelCallable: true,
  voiceCallable: true,
  confirmation: { required: true, expiresInMs: 30_000 },
  stalePolicy: { mode: 'revalidate', stateKeys: ['activeProjectId', 'activeThreadId', 'activeViewId', 'settingsCategory'] },
  paramsSchema: mcpToggleParamsSchema,
})

export const threadArchiveAction = defineAction<ThreadArchiveParams>({
  id: 'thread.archive',
  title: '归档对话',
  description: '归档指定对话。',
  attachTo: { entityType: 'thread' },
  availableWhen: ({ target }) => !target.state?.archived && !target.state?.sensitive,
  executeScope: 'object',
  risk: 'medium',
  modelCallable: true,
  voiceCallable: true,
  confirmation: { required: true, expiresInMs: 30_000 },
  stalePolicy: { mode: 'revalidate', stateKeys: ['activeThreadId', 'projectId', 'archived', 'running'] },
  paramsSchema: threadArchiveParamsSchema,
  paramsFrom: ({ target }) => ({ threadId: target.entity?.id }),
})

export const threadPinAction = defineAction<ThreadPinParams>({
  id: 'thread.pin',
  title: '置顶对话',
  description: '置顶或取消置顶指定对话。',
  attachTo: { entityType: 'thread' },
  availableWhen: ({ target }) => !target.state?.archived && !target.state?.sensitive,
  executeScope: 'object',
  risk: 'low',
  modelCallable: true,
  voiceCallable: true,
  paramsSchema: threadPinParamsSchema,
  paramsFrom: ({ target }) => ({ threadId: target.entity?.id }),
})

export const threadSwitchAction = defineAction<ThreadSwitchParams>({
  id: 'thread.switch',
  title: '切换对话',
  description: '切换到指定对话。',
  attachTo: { entityType: 'thread' },
  availableWhen: ({ target }) => !target.state?.archived && !target.state?.sensitive,
  executeScope: 'object',
  risk: 'low',
  modelCallable: true,
  voiceCallable: true,
  paramsSchema: threadSwitchParamsSchema,
  paramsFrom: ({ target }) => ({ threadId: target.entity?.id }),
})

// “当前”只由本地明确的口令绑定。命令生成时保存 ID，执行时不再查找替代对象。
export const currentProjectPinAction = defineAction<ProjectPinParams>({
  ...projectPinAction,
  id: 'project.pin.current',
  title: '置顶当前项目',
  attachTo: { role: 'page' },
  executeScope: 'page',
  modelCallable: false,
  availableWhen: ({ target }) => Boolean(target.state?.activeProjectId),
  paramsFrom: ({ target }) => ({ projectId: target.state?.activeProjectId }),
})

export const currentThreadPinAction = defineAction<ThreadPinParams>({
  ...threadPinAction,
  id: 'thread.pin.current',
  title: '置顶当前对话',
  attachTo: { role: 'page' },
  executeScope: 'page',
  modelCallable: false,
  availableWhen: ({ target }) => Boolean(target.state?.activeThreadId),
  paramsFrom: ({ target }) => ({ threadId: target.state?.activeThreadId }),
})

export const currentThreadArchiveAction = defineAction<ThreadArchiveParams>({
  ...threadArchiveAction,
  id: 'thread.archive.current',
  title: '归档当前对话',
  attachTo: { role: 'page' },
  executeScope: 'page',
  modelCallable: false,
  availableWhen: ({ target }) => Boolean(target.state?.activeThreadId),
  paramsFrom: ({ target }) => ({ threadId: target.state?.activeThreadId }),
  stalePolicy: { mode: 'revalidate', stateKeys: ['activeProjectId', 'activeThreadId', 'activeViewId'] },
})

export const taskCardCreateAction = defineAction<EmptyParams>({
  id: 'task-card.create',
  title: '打开新建任务卡窗口',
  description: '在项目首页打开新建窗口，不保存也不执行。',
  attachTo: { role: 'page' },
  executeScope: 'page',
  risk: 'low',
  modelCallable: true,
  voiceCallable: true,
  availableWhen: ({ target }) => target.state?.activeViewId === 'home',
  paramsSchema: emptyParamsSchema,
})

export const taskCardRefreshAllAction = defineAction<EmptyParams>({
  ...taskCardCreateAction,
  id: 'task-card.refreshAll',
  title: '刷新全部任务卡',
  description: '刷新当前项目首页的全部任务卡。',
})

export const systemOpenAppAction = defineAction<SystemOpenAppParams>({
  id: 'system.openApp',
  title: '打开电脑应用',
  description: '在 macOS 上打开指定应用。',
  attachTo: { role: 'page' },
  executeScope: 'system',
  risk: 'low',
  modelCallable: true,
  voiceCallable: true,
  paramsSchema: systemOpenAppParamsSchema,
})

export const systemOpenUrlAction = defineAction<SystemOpenUrlParams>({
  id: 'system.openUrl',
  title: '打开网页',
  description: '在默认浏览器中打开指定网页。',
  attachTo: { role: 'page' },
  executeScope: 'system',
  risk: 'low',
  modelCallable: true,
  voiceCallable: true,
  paramsSchema: systemOpenUrlParamsSchema,
})

function readString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
