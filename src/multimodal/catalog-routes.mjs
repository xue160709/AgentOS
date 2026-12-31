// Public directory and renderer share these reviewed destinations. Aliases and
// executor parameters stay local. A match is never an authorization.
export const settingsReturnCommands = Object.freeze([
  '返回应用', '回到应用', '返回到应用', '退出设置', '关闭设置', '返回主应用', '返回主窗口',
  'back to app', 'back to the app', 'return to app', 'close settings', 'exit settings',
])

export const navigationRoutes = Object.freeze([
  { id: 'home', label: '首页', path: '/home', aliases: ['项目首页', '主页', '主页面', 'home', 'project home'],
    action: 'app.navigate', params: { view: 'home' } },
  { id: 'settings.leave', label: settingsReturnCommands[0], aliases: settingsReturnCommands.slice(1),
    action: 'settings.leave', params: {} },
  { id: 'settings.general', label: '模型设置', path: '/settings/general',
    aliases: ['设置', '全局设置', '模型与工具', '模型与工具设置', 'settings', 'model settings', 'models & tools', 'general settings'],
    action: 'settings.open', params: { category: 'general' } },
  { id: 'library', label: '资料库', path: '/library', aliases: ['本地资料库', '文档资料库', 'library', 'document library'],
    action: 'app.navigate', params: { view: 'library' } },
  { id: 'memory', label: '记忆', path: '/memory', aliases: ['记忆库', '记忆页面', '记忆中心', 'memory', 'memory center'],
    action: 'app.navigate', params: { view: 'memory' } },
  { id: 'search.all', label: '全局搜索', aliases: ['搜索', '搜索窗口', '搜索框', 'search', 'global search', 'search window'],
    action: 'search.open', params: { scope: 'all' } },
  { id: 'docs', label: '文档', path: '/docs', aliases: ['文档页', '帮助文档', 'docs', 'documentation'],
    action: 'app.navigate', params: { view: 'docs' } },
  { id: 'settings.search', label: '搜索设置', path: '/settings/search',
    aliases: ['全局搜索设置', '网络搜索设置', '网页搜索设置', '联网搜索设置', 'WebSearch 设置', 'search settings', 'web search settings'],
    action: 'settings.open', params: { category: 'search' } },
  { id: 'settings.mcp', label: 'MCP 设置', path: '/settings/mcp',
    aliases: ['工具连接', '工具连接设置', '工具连接 (MCP)', 'MCP 服务设置', 'MCP settings', 'tool connections', 'tool connections (MCP)'],
    action: 'settings.open', params: { category: 'mcp' } },
  { id: 'settings.skills', label: '常规设置', path: '/settings/skills',
    aliases: ['常规', '通用设置', '应用偏好', '技能设置', '项目技能设置', 'Skills 设置', 'skill settings', 'skills settings', 'preferences', 'application preferences'],
    action: 'settings.open', params: { category: 'skills' } },
  { id: 'settings.agent', label: '智能体设置', path: '/settings/agent',
    aliases: ['项目助手设置', '项目助手', 'Project assistant settings', 'Project assistant', 'Agent 设置', 'Agent 模式', 'Agent 模式设置', 'Agent Mode 设置', '项目 Agent 设置', 'agent settings', 'agent mode', 'agent mode settings'],
    action: 'settings.open', params: { category: 'agent' } },
  { id: 'settings.website-bindings', label: '网站连接设置', path: '/settings/website-bindings',
    aliases: ['网站连接', '网站绑定', '网站绑定设置', 'website connections', 'website bindings', 'website settings'],
    action: 'settings.open', params: { category: 'website-bindings' } },
  { id: 'settings.updates', label: '更新设置', path: '/settings/updates',
    aliases: ['版本更新', '版本更新设置', '软件更新', 'updates', 'update settings', 'version settings', 'software updates'],
    action: 'settings.open', params: { category: 'updates' } },
  { id: 'settings.developer', label: '开发者设置', path: '/settings/developer',
    aliases: ['开发者模式', '开发设置', '调试设置', 'developer mode', 'developer settings', 'debug settings'],
    action: 'settings.open', params: { category: 'developer' } },
  { id: 'search.chats', label: '搜索对话', aliases: ['对话搜索', '聊天搜索', '会话搜索', 'chat search', 'thread search'],
    action: 'search.open', params: { scope: 'chats' } },
  { id: 'search.files', label: '搜索文件', aliases: ['文件搜索', '项目文件搜索', 'file search', 'project file search'],
    action: 'search.open', params: { scope: 'files' } },
  { id: 'search.memory', label: '搜索记忆', aliases: ['记忆搜索', '知识搜索', 'memory search', 'knowledge search'],
    action: 'search.open', params: { scope: 'memory' } },
  { id: 'search.messages', label: '搜索消息', aliases: ['消息搜索', '聊天记录搜索', 'message search', 'chat history search'],
    action: 'search.open', params: { scope: 'messages' } },
  { id: 'search.skills', label: '搜索技能', aliases: ['技能搜索', 'skill search', 'skills search'],
    action: 'search.open', params: { scope: 'skills' } },
  { id: 'search.tasks', label: '搜索任务', aliases: ['任务搜索', 'task search'],
    action: 'search.open', params: { scope: 'tasks' } },
  { id: 'side-panel.files', label: '文件面板', aliases: ['文件树', '项目文件', '项目文件树', 'file panel', 'file tree', 'project files'],
    action: 'side-panel.open', params: { panel: 'files', open: true } },
  { id: 'agent-status', label: '智能体状态', aliases: ['Agent 状态', 'Agent 状态面板', '状态面板', 'agent status', 'status panel'],
    action: 'agent-status.open', params: { refresh: false } },
  { id: 'sidebar.collapse', label: '收起侧栏', aliases: ['隐藏侧栏', '折叠侧栏', 'collapse sidebar', 'hide sidebar'],
    action: 'sidebar.set', params: { collapsed: true } },
  { id: 'sidebar.expand', label: '展开侧栏', aliases: ['打开侧栏', '显示侧栏', 'expand sidebar', 'open sidebar', 'show sidebar'],
    action: 'sidebar.set', params: { collapsed: false } },
].map(route => Object.freeze({
  ...route, aliases: Object.freeze(route.aliases), params: Object.freeze(route.params),
})))

// WeixinPage starts login on mount. Do not promote either route to a voice destination.
export const manualRoutes = Object.freeze([
  { id: 'weixin', label: '微信聊天', path: '/weixin' },
  { id: 'settings.weixin', label: '微信设置', path: '/settings/weixin' },
].map(route => Object.freeze(route)))

// These entries describe click paths with no automatic executor. Keep the
// public names and the renderer veto in sync even when the index is offline.
export const manualControls = Object.freeze({
  'project.settings': '项目设置',
  'project.pages': '项目页面',
  'chat.recent': '最近对话',
  'workspace.tools': '工作区工具',
  'chat.bots': 'Bot 管理',
  'chat.group': '新建群聊',
})
const key = text => text.toLowerCase().replace(/\s+/gu, '')
const manualNames = new Set([
  ...manualRoutes.map(route => route.label), ...Object.values(manualControls),
  // The voice normalizer treats 聊天 and 会话 as 对话.
  '微信对话',
].map(key))

export function isManualDestination(name) {
  const value = key(name)
  return manualNames.has(value) ||
    manualNames.has(value.replace(/(?:的|这个|那个)?(?:页面|窗口|界面|页|面板|page|window|screen)$/u, ''))
}
