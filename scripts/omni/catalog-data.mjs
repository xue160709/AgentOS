// Reviewed descriptions only. Neither the raw inventory nor live labels are
// inputs to this module. A new route must be reviewed here before publication.
import { manualControls, manualRoutes, navigationRoutes } from '../../src/multimodal/catalog-routes.mjs'

const descriptions = {
  home: '返回主工作区，继续当前项目、对话或已打开的项目页面。',
  docs: '查看应用文档入口。当前为占位页，尚未提供完整帮助内容。',
  library: '浏览本地资料库中的分组和文档。文档内容和可用来源只在当前授权范围内显示。',
  memory: '在本机查看和管理可用记忆。记录内容、个人画像和来源按当前权限显示。',
  weixin: '查看微信聊天。打开页面可能发起登录，请使用应用中的微信入口。',
  'settings.leave': '从设置返回应用，恢复原来的项目页面、对话或本地应用。不会自动保存或丢弃编辑。',
  'settings.general': '查看模型与工具的连接状态，管理可用的模型服务和命令行工具。打开设置不会切换当前对话使用的模型。',
  'settings.mcp': '查看工具连接（MCP）及其状态。切换当前项目使用的服务需要另行确认。',
  'settings.agent': '查看当前项目的 Agent 模式，设置项目使用的用户背景与智能体身份。',
  'settings.weixin': '查看微信连接与侧栏显示选项。打开时可能发起登录，请从设置中手动进入。',
  'settings.search': '配置联网搜索服务和搜索偏好。要查找项目内容，请用全局搜索。',
  'settings.skills': '管理语言、桌面偏好、语音快捷键和侧栏中的项目技能显示。',
  'settings.website-bindings': '查看网站与本地项目的连接。断开连接需要在该页面另行确认。',
  'settings.updates': '查看当前应用版本与更新进度。检查、下载或安装更新取决于桌面版本及更新状态。',
  'settings.developer': '在允许开发者模式的环境中查看本地维护选项。清理数据需要在界面中单独确认。',
  'search.all': '可搜索对话、文件、记忆、消息、技能或任务。搜索词只用于检索。',
  'search.chats': '按对话标题查找有权查看的对话，选择结果后进入该对话。',
  'search.files': '在可用项目及文件夹范围内查找文件，选中结果后查看文件。',
  'search.memory': '查找当前授权范围内的记忆，按原有来源打开匹配项。',
  'search.messages': '搜索对话中的消息正文，选择结果后定位到相关消息。',
  'search.skills': '查找项目可用的技能。查找技能不会运行它。',
  'search.tasks': '查找任务相关条目，按应用提供的结果进入对应的对话或页面。',
  'side-panel.files': '在支持右侧面板的工作区显示当前项目的文件树。',
  'agent-status': '打开当前工作区的智能体状态面板。可用信息取决于当前运行环境。',
  'sidebar.collapse': '收起左侧导航栏，为主工作区留出更多空间。',
  'sidebar.expand': '显示左侧导航栏，查看当前可用的项目、对话或设置分类。',
}

const controls = {
  'settings.website-bindings': ['refresh', 'WebsiteBindingsSettingsPage', 'button', '重新读取网站连接列表'],
  'settings.skills': ['voiceShortcut', 'ProjectSkillsSettingsPage', 'combobox', '设置命令窗口的快捷键'],
  'settings.updates': ['check', 'AppUpdateSection', 'button', '在支持更新的版本中检查新版本'],
}

const conditions = {
  'settings.leave': '当前位于设置，且没有待处理的编辑或保存',
  'settings.developer': '当前构建或桌面环境已开启开发者设置',
  'agent-status': '当前工作区可显示智能体状态',
  'side-panel.files': '可显示项目文件面板的工作区',
}

// Distinct collections let the host preserve the exact visible order and reject
// incomplete lists. No public collection promises arbitrary batch writes.
const objects = [
  { kind: 'Collection', id: 'projects', page: '/home', label: '项目', resolve: 'selected,ordinal,query' },
  { kind: 'Collection', id: 'threads', page: '/home', label: '对话', resolve: 'selected,ordinal,query' },
  { kind: 'Collection', id: 'task-cards', page: '/home', label: '任务卡', resolve: 'ordinal,query' },
  { kind: 'Template', id: 'workspace', page: '/home', label: '当前工作区' },
  { kind: 'Template', id: 'application', label: '应用' },
]

// Action names match the SDK. A separate capability ID allows finding a
// conditional operation by name without making it a navigation destination.
const operations = [
  { id: 'project.switch', ref: 'projects', label: '切换项目', requires: '一个可用项目',
    effect: '进入指定项目的工作区。名称重复时先选择项目。' },
  { id: 'project.pin', ref: 'projects', label: '置顶或取消置顶项目', input: 'pinned', requires: '一个可用项目',
    effect: '改变指定项目在侧栏中的置顶状态。' },
  { id: 'thread.switch', ref: 'threads', label: '切换对话', requires: '一个可用且未归档的对话',
    effect: '进入指定对话。重名时先选择目标。' },
  { id: 'thread.pin', ref: 'threads', label: '置顶或取消置顶对话', input: 'pinned', requires: '一个可用且未归档的对话',
    effect: '改变指定对话在所属项目中的置顶状态。' },
  { id: 'thread.archive', ref: 'threads', label: '归档对话', confirm: true, requires: '明确的可归档对话',
    effect: '确认后将指定对话移出当前对话列表。若目标或运行状态改变，需要重新核实。' },
  { id: 'thread.new', ref: 'workspace', label: '新建对话', requires: '当前项目允许聊天',
    effect: '在当前项目中新建一条对话。' },
  { id: 'skill.run', ref: 'workspace', label: '运行项目技能', input: 'skillName', confirm: true, requires: '当前项目内唯一且可用的技能',
    effect: '确认后在当前项目中运行所选技能，可能启动新的任务。' },
  { id: 'composer.setText', ref: 'workspace', label: '填写输入框', input: 'text', requires: '当前输入框可用',
    effect: '将指定文字放入当前输入框，暂不发送。' },
  { id: 'composer.send', ref: 'workspace', label: '发送消息', input: 'text', requires: '当前项目允许发送且用户明确要求发送',
    effect: '在当前对话发送明确指定的文字或当前草稿，可能启动智能体任务。' },
  { id: 'task-card.open', ref: 'task-cards', label: '打开任务卡', requires: '当前项目首页中可用的任务卡',
    effect: '查看指定任务卡。' },
  { id: 'task-card.refresh', ref: 'task-cards', label: '刷新任务卡', requires: '当前项目首页中可用的任务卡',
    effect: '请求更新指定任务卡的内容。' },
  { id: 'task-card.create', ref: 'workspace', label: '新建任务卡', requires: '当前项目首页支持任务卡',
    effect: '打开新建任务卡窗口，尚未保存或执行任务。' },
  { id: 'task-card.refreshAll', ref: 'workspace', label: '刷新全部任务卡', requires: '当前项目首页支持任务卡',
    effect: '请求更新当前项目首页的全部任务卡。' },
  { id: 'model.switch', ref: 'workspace', label: '切换模型', input: 'modelName', confirm: true, requires: '唯一且可用的模型',
    effect: '确认后更改当前对话或项目首页下一次请求使用的模型。' },
  { id: 'mcp.toggle', ref: 'workspace', label: '启用或停用 MCP 服务', input: 'serverName,enabled', confirm: true, requires: '唯一的工具连接和未变更的项目配置',
    effect: '确认后改变当前项目的 MCP 服务启用状态，保留其他项目的配置。' },
  { id: 'system.openApp', ref: 'application', label: '打开电脑应用', input: 'appName', requires: '系统支持且指定应用可用',
    effect: '通过桌面系统打开指定的本地应用。' },
  { id: 'system.openUrl', ref: 'application', label: '在浏览器打开网页', input: 'url', requires: '明确且允许的网页地址',
    effect: '通过默认浏览器访问指定网页。' },
  { id: 'settings.describe', ref: 'application', label: '查看界面摘要', input: 'topic', requires: '当前会话允许读取摘要',
    effect: '按请求说明当前页面、模型配置、搜索、MCP 或控件覆盖情况。仅在本地读取允许的摘要。' },
  { id: 'side-panel.close', action: 'side-panel.open', params: { panel: 'files', open: false }, ref: 'application',
    label: '关闭文件面板', requires: '文件面板可用', effect: '关闭当前项目右侧的文件面板。' },
  { id: 'agent-status.refresh', action: 'agent-status.open', params: { refresh: true }, ref: 'application',
    label: '刷新智能体状态', requires: '当前工作区支持状态查询', effect: '请求重新检查当前智能体的运行状态。' },
]

// Non-routed entries describe an existing click path only. They never receive
// an SDK action or a fixed page inferred from an enclosing component.
const manual = {
  'project.settings': '从项目菜单查看项目配置、文件夹和项目首页选项。',
  'project.pages': '从侧栏打开可用的项目页面。带子菜单的入口可展开后选择具体页面。',
  'chat.recent': '从侧栏查看最近使用的对话，选择条目后继续查看。',
  'workspace.tools': '在右侧面板使用可用的浏览器、终端或媒体标签，具体工具由当前环境决定。',
  'chat.bots': '通过侧栏的管理入口查看和编辑可用的机器人。',
  'chat.group': '从侧栏新建群聊，选择参与者后开始对话。',
}

const primary = new Set(['home', 'settings.general', 'library', 'memory', 'search.all', 'docs'])

function navigation({ id, label, path, action, params }) {
  const purpose = descriptions[id]
  if (!purpose) throw Error('Missing navigation review for ' + id)
  const condition = conditions[id]
  const details = []
  if (controls[id]) {
    const [name, component, role, effect] = controls[id]
    details.push({ kind: 'Control', id: id + '.' + name, page: path, component, role, effect })
  }
  const search = action === 'search.open'
  if (search) details.push({ kind: 'Lookup', id: id + '.lookup', label, input: 'query', returns: 'label' })
  return {
    id, label, page: path, purpose, details, action, params,
    mode: !action ? 'discover' : condition ? 'context' : 'direct',
    layer: primary.has(id) ? 'L0' : 'L1',
    requires: condition ? [condition] : [],
    basis: path ? '已核对应用路由、页面分发与入口条件' : '已核对主窗口事件与控件效果',
    ...(search ? { search: 'query', returns: 'label' } : {}),
  }
}

const entries = [
  ...navigationRoutes.map(navigation),
  ...manualRoutes.map(navigation),
  ...Object.entries(manualControls).map(([id, label]) => ({ id, label, purpose: manual[id], layer: 'L2', mode: 'discover',
    basis: '已核对侧栏、项目菜单及工作区内的手动入口', requires: [] })),
  ...operations.map(({ id, action = id, label, effect, input, params, ref, requires, confirm }) => ({
    id: 'help.' + id, label, action, params, input, purpose: effect,
    page: objects.find(item => item.id === ref).page,
    mode: confirm ? 'confirm' : 'context', layer: 'L2',
    requires: confirm ? [requires, '在本机确认目标与后果'] : [requires],
    basis: '已核对 SDK 动作、参数与主窗口执行器',
  })),
]

// Private audit binding only. Do not pass these records to the renderer.
export function catalogFeatures() {
  return entries.map(({ id, label, page, action, params, mode, layer, requires, basis }) => ({
    id, label, page, action, params: { ...params }, mode, layer, requires: [...requires], basis,
    sdk: Boolean(action), destination: Boolean(page && layer !== 'L2'), reviewed: true,
  }))
}

export function publicDeclarations() {
  const capabilities = entries.map(({ id, label, page, input, search, returns, purpose, details, layer, mode, action }) => ({
    kind: 'Capability', id, label, page, input, search, returns,
    visibility: layer === 'L0' ? 'default' : mode === 'direct' ? 'demand' : 'conditional',
    proof: { reviewed: true, sdk: action },
    detailRows: [{ kind: 'Capability', id, purpose }, ...(details ?? [])],
  }))
  const actions = operations.map(({ id, action = id, label, ref, effect, input, confirm }) => ({
    kind: 'Action', id, label, ref, effect, input, visibility: 'conditional',
    confirm: confirm ? 'required' : 'none', proof: { reviewed: true, sdk: action },
  }))
  return [...capabilities, ...objects.map(row => ({ ...row, proof: { reviewed: true } })), ...actions]
}
