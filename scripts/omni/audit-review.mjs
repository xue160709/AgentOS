// This is a private adapter for the OmniUI audit. It is not shipped or used
// as an execution allowlist. A declaration in a .map() is one source.
import { createHash } from 'node:crypto'

// Only explicit, single-control JSX wrappers. Compound widgets (e.g. the model
// and effort pickers) are already represented by their own native controls.
export const wrappers = [
  { name: 'SemanticButton', tag: 'button', id: 'semantic.id' },
  ...['Button', 'Control', 'More', 'BotRemember', 'NewGroupChatButton', 'BotManageButton', 'RefreshActivity']
    .map(name => ({ name, tag: 'button' })),
  { name: 'PeriodSelect', tag: 'select' },
]

// Match the reviewed opening tag (including handler and arguments), never
// just a label, file, callback name or the page surrounding a control.
// The strings on the right are IDs from catalogFeatures(), not a second
// registry. Wrappers with changing effects (send/stop, show/hide) are omitted.
const bindings = {
  AppShellSidebar: {
    '2bc2927bbdc2c01c': 'memory',          // onOpenMemory -> navigateAppView('memory')
    ee4361ba0083af8a: 'library',           // onOpenLibrary -> navigateAppView('library')
    cdff036448b25ceb: 'weixin',            // onOpenWeixin, manual only
    fa739e966251737d: 'chat.bots',         // BotManageButton
    aeb3762e7d92c23d: 'chat.group',        // NewGroupChatButton
    '0e5dc49bd4e87557': 'search.all',      // onOpenSearch -> scope 'all'
    b8c2d06cae773658: 'settings.leave',  // onLeaveSettings -> restore the original workspace
    '4770d65f28499486': 'settings.general', // footer -> onOpenSettingsCategory('general')
    f8f8cb4fb1e981c9: 'help.project.switch', // onSelectProject(project.id)
    'c4de6139fde6b602': 'help.thread.switch', // onSelectThread(thread.id)
    'cf9cc30315d2e2b6': 'help.thread.pin', // onToggleThreadPinned(thread.id)
    'b7e55ab4b19939ba': 'help.thread.archive', // requestArchive(thread, 'button')
    c26450c0169b1112: 'help.skill.run',     // dedicated run button, not select-or-run
  },
  AppAgentStatusPopover: { '1b06db8036ff1c3f': 'help.agent-status.refresh' },
  'bots/BotRail': {
    ca4adb207607c27e: 'chat.bots', // bots.open(), not the profile editor
    '4a3d459b68cbffea': 'chat.group',
  },
  'chat/Composer': {
    '4ec2d4696d3aac4a': 'help.composer.setText', // draft value, no submit
    bfaf1ec7b0cdd71a: 'help.model.switch', // both use ChatPage.pickChatMenuRow
    cc03ee08ff2eb054: 'help.model.switch',
  },
  'chat/ProjectHomeSurface': {
    '921c3212cdb1c7cb': 'help.project.switch', // onSelectProject(item.id)
    '1c173cdf5230d01d': 'help.task-card.create', // opens empty dialog, does not save
    '37a7c29737014721': 'help.mcp.toggle', // enabled override for a named server
  },
  'project-app/PagePlugins': {
    'd4149bc6b51baf43': 'project.pages', // discover only: expand, or select the page
    '363f8f49721213bc': 'project.pages',  // discover only: select a registered child
  },
}

// Local workspace commands bind to a particular mounted object and do not
// delegate to a menu or public catalog route. Coverage here measures only
// independently callable catalog features. Each digest covers this group's controls
// (including event expressions and occurrence count). An edit or an added
// declaration requires re-review. No group can grant a feature binding.
const reviews = [
  ['shell', 'c618a0efc7f16c2f', 'AppShell AppShellSidebar AppShellWorkspace SettingsNavigation AppAgentStatusPopover AgentModeControls AgentModeMenu AgentModeDialog AgentOSPairingDialog',
    '工作区的初始化、窗口、弹层和条件切换依赖现场状态，不能等同于固定目的地',
    '保留原控件。单独核对分支、项目、编辑状态及切换副作用'],
  ['search', '909bb02f136c9a74', 'activity RecentChats AppSearchModal setting/TokenUsageSection',
    '筛选、排序、分页或选择检索结果依赖当前数据，与打开检索范围不同',
    '保留原筛选和结果选择流程，先核对实时列表与搜索范围'],
  ['files', 'be1f297a14b043a1', 'AppFileTreePane AppWorkspaceSidePanel ProjectFilePreviewOverlay SideBrowser SideMedia SideTerminal WorkspaceFileActions',
    '工作区标签、文件或媒体操作依赖当前面板、路径或进程',
    '保留原面板操作，按当前项目重新核对进程或资源授权'],
  ['projects', '0e4eaa58a87332b8', 'ProjectSettingsDialog project-app/BackgroundRuns project-app/ChatPanel project-app/NativeControls project-app/PagePlugins project-app/ProjectAppHome',
    '项目页面或运行任务由当前项目及插件提供，静态说明不授予执行权',
    '在对应项目内操作，核对页面授权、任务状态及写入后果'],
  // Confirming the remaining guests only changes the draft. Dispatch still
  // requires reviewing the current project, moderator and explicit recipients.
  ['bots', 'c76980c92028f10b', 'bots/BotDraftEntry bots/BotGroupDialog bots/BotManager bots/BotMemories bots/BotPicker bots/BotRail bots/BotWorkspace memory/MemoryPage',
    '机器人、记忆和私聊依赖其所有者与授权，不使用普通项目对话作为替代目标',
    '使用原管理、编辑或选择入口，不公开成员、记忆或记录内容'],
  // Edit, cancel, copy and move-to-draft are bound to one visible message.
  // The same submit control can resend or preserve text depending on history.
  // “Keep draft” dismisses only this editor's comparison. Replacing the
  // original is sensitive and remains outside direct voice execution.
  // Code and diagram copy controls keep their names while local success
  // feedback expires. Their content is still bound to this thread.
  ['chat', '422da4af69b0ad9e', 'chat/AgentInputPromptModal chat/ChatStartView chat/ChatThreadView chat/Composer chat/ComposerReferenceDialog chat/FailedPromptRecovery chat/GenerativeWidget chat/RichCodeBlock chat/SubagentPanel chat/Transcript',
    '消息、附件、编辑或审批操作取决于本轮对话和运行状态',
    '保留当前会话的输入和确认流程。运行中的发送按钮会停止任务，不能按固定发送统计'],
  ['cards', 'c386efeeee979f70', 'chat/ProjectHomeSurface',
    '卡片布局、局部编辑、弹窗和自动保存有独立状态，不能用打开任务卡或设置代替',
    '保留原控件，关联独立动作前核实卡片、草稿、权限与保存结果'],
  ['group', '69af77c2de5b3a61', 'collaboration/DiscussionForm collaboration/GroupBotInvite collaboration/GroupComposer collaboration/GroupReview collaboration/Panel collaboration/RecordView collaboration/SelectionActions collaboration/SideChat',
    '群聊、讨论和审阅操作有各自的参与者、选区或预算约束',
    '在对应讨论中选择目标并确认，不复用普通会话执行器'],
  ['runtime', '50ad12daecb0e10a', 'LocalAppOnboardingDialog LocalAppWorkspace ResizableRuntimePreview RuntimeDetailsDialog RuntimeOnboardingDialog RuntimeWorkspace chat/ProjectChatWindowPage chat/ProjectHomeRuntimeView chat/RuntimeDevelopmentWindowPage chat/use-app-window-followup',
    '本地应用运行控制或独立聊天窗口处理器依赖来源窗口及进程，不能转交当前主窗口',
    '在原窗口操作，单独核对所有者、进程、状态与可信确认'],
  ['settings', '128920175d204573', 'SaveStatusIndicator setting/AgentModeSettingsPage setting/AgentBackendsSettingsPage setting/AppUpdateSection setting/ClaudeAgentSettingsPage setting/CliBackendSettingsPanel setting/DeveloperSettingsPage setting/McpConnectionForm setting/McpSettingsPage setting/ModelAccountForm setting/ProjectSkillsSettingsPage setting/WebsiteBindingsSettingsPage WeixinPage',
    '账户、配置、更新或连接操作可能打开子流程或改变已保存状态，与打开设置页不同',
    '保留原有设置流程。写入需要独立参数、权限、确认和读回'],
  ['voice', '7e9db3279bafcadb', 'live/LivePanel voice-main voice-quick-actions',
    '录音、会话、输入和确认由本地窗口管理，不能让语音指令批准自身',
    '使用绑定本轮窗口和请求的原始控件'],
]
const file = name => (/^(project-app|live)\/|^voice-/.test(name) ? '' : 'components/') + name + '.tsx'
const reviewedPaths = new Map(reviews.flatMap(([group, , files]) => files.split(' ').map(name => [file(name), group])))
const reviewedEffects = new Map(Object.entries(bindings).map(([name, hashes]) => [file(name), hashes]))

const exclusions = {
  group: ['业务对象分组本身不执行操作', '按上下文核对该对象已有的动作'],
  input: ['此输入要求明确的字段值与编辑上下文', '保留原输入方式，不从导航词推断值'],
  choice: ['此选择依赖当前候选、权限或配置', '使用原列表和状态校验，不能由打开父页代替'],
  external: ['链接离开应用或打开外部资源', '保留原链接并由用户核对目的地'],
  dynamic: ['链接地址由运行时数据产生', '在原页面核实链接和打开方式，不推断为站内导航'],
  anchor: ['哈希链接指向局部资源、子视图或编辑中的页面', '核实完整目标及离页保存效果，不归并到父页'],
}

export function reviewSources(rows, registry) {
  const groups = new Map()
  const mapped = new Set()
  const rules = []
  const pending = []
  const bound = new Set()
  const byId = new Map(registry.map(f => [f.id, f]))
  const destinations = new Map(registry.filter(f => f.destination).map(f => [f.page, f.id]))
  function exclude(keys, [reason, remedy]) {
    rules.push({ match: { keys }, reason, remedy })
  }
  for (const row of rows) {
    if (row.forbidden || ['sensitive', 'non-user'].includes(row.category)) continue
    const path = row.path.replaceAll('\\', '/').replace(/^(?:\.\.\/){3}src\//, '')
    const id = row.kind === 'Capability' && path === 'multimodal/catalog-routes.mjs'
      ? destinations.get(row.page)
      : reviewedEffects.get(path)?.[row.sourceHash]
    if (id) {
      if (!byId.has(id)) throw Error('Missing reviewed catalog feature: ' + id)
      const proof = path + '#' + (row.kind === 'Capability' ? row.page : row.sourceHash)
      if (mapped.has(proof)) throw Error('Duplicate reviewed origin: ' + row.key)
      mapped.add(proof)
      rules.push({ match: { keys: [row.key] }, feature: id })
      bound.add(id)
    } else if (['Control', 'More'].includes(row.wrapper) && path.startsWith('components/library/')) {
      // A call site may not include the private marker set inside library/common.tsx.
      exclude([row.key], ['资料库包装组件内部标有敏感属性', '保持隔离，不披露记录或自动执行'])
    } else if (path === 'multimodal/semantic-controls.tsx' && row.handler === undefined) {
      exclude([row.key], ['通用按钮实现不对应固定业务动作', '分别核对每个包装调用点'])
    } else if (Object.hasOwn(exclusions, row.category)) {
      exclude([row.key], exclusions[row.category])
    } else if (row.category === 'control' && reviewedPaths.has(path)) {
      const group = reviewedPaths.get(path)
      if (!groups.has(group)) groups.set(group, [])
      groups.get(group).push({ path, row })
    } else {
      pending.push({ group: 'unknown', keys: [row.key] })
    }
  }
  for (const [group, expected, , reason, remedy] of reviews) {
    const entries = groups.get(group) ?? []
    const effects = entries.map(({ path, row }) =>
      JSON.stringify([path, row.wrapper, row.tag, row.sourceHash, row.fingerprint])).sort()
    const digest = createHash('sha256').update(effects.join('\n')).digest('hex').slice(0, 16)
    const keys = entries.map(({ row }) => row.key).sort()
    if (digest !== expected) pending.push({ group, digest, keys })
    else if (keys.length) exclude(keys, [reason, remedy])
  }
  // An intentionally standalone command has no UI origin. Losing an earlier
  // origin is different: require a new review even when other sources for
  // the same feature still exist and the SDK still exports that action.
  for (const [path, hashes] of reviewedEffects) {
    for (const [digest, feature] of Object.entries(hashes)) {
      if (!mapped.has(path + '#' + digest)) pending.push({ group: 'missing-control', path, digest, feature, keys: [] })
    }
  }
  for (const [page, feature] of destinations) {
    if (!mapped.has('multimodal/catalog-routes.mjs#' + page)) pending.push({ group: 'missing-route', page, feature, keys: [] })
  }
  return { rules, bound, pending }
}
