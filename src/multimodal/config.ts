import {
  createLlmResolver,
  defineMultimodalConfig,
  type IntentResolver,
  type ResolvedInteraction,
} from '@xue160709/omni-ui-react'
import { normalizeLlmHypotheses, normalizeLlmOutput, rankInteractionCandidates } from '@xue160709/omni-ui-core/advanced'
import type { LlmResolverInput } from '@xue160709/omni-ui-core'

import {
  agentStatusOpenAction,
  appNavigateAction,
  composerSendAction,
  composerSetTextAction,
  mcpToggleAction,
  modelSwitchAction,
  projectPinAction,
  projectSwitchAction,
  settingsDescribeAction,
  searchOpenAction,
  settingsOpenAction,
  sidebarSetAction,
  sidePanelOpenAction,
  skillRunAction,
  systemOpenUrlAction,
  taskCardOpenAction,
  taskCardRefreshAction,
  threadArchiveAction,
  threadNewAction,
  threadPinAction,
  threadSwitchAction,
} from './actions'
import { normalizeAgentOsIntentOutputForPageActions } from './intent-normalizer'

export const agentOsMultimodalConfig = defineMultimodalConfig({
  rules: [
    {
      id: 'thread.new',
      patterns: ['新建对话', '新建聊天', '创建新对话', '开一个新对话', '再开一个新的', 'new thread', 'new chat', 'create new thread', 'start a new chat'],
      target: 'page.current',
      actionId: threadNewAction.id,
    },
    {
      id: 'app.navigate.home',
      patterns: ['打开首页', '回到首页', '打开项目首页', '回到项目首页', '打开主页面', '返回工作台', 'open home', 'go home', 'open project home', 'back to home', 'open workspace'],
      target: 'page.current',
      actionId: appNavigateAction.id,
      params: { view: 'home' },
    },
    {
      id: 'app.navigate.docs',
      patterns: ['打开文档', '打开文档页', '进入文档', '查看文档', '打开帮助文档', 'open docs', 'open documentation', 'show docs', 'view docs'],
      target: 'page.current',
      actionId: appNavigateAction.id,
      params: { view: 'docs' },
    },
    {
      id: 'project.switch.by-index',
      patterns: ['打开{project}项目', '切换到{project}项目', '进入{project}项目', 'open {project} project', 'switch to {project} project', 'go to {project} project'],
      target: { kind: 'entity', entityType: 'project', slot: 'project', by: 'labelOrIndex' },
      actionId: projectSwitchAction.id,
    },
    {
      id: 'project.pin.current',
      patterns: ['置顶当前项目', '把当前项目置顶', 'pin current project', 'pin this project'],
      target: 'page.current',
      actionId: projectPinAction.id,
      params: { pinned: true },
    },
    {
      id: 'project.unpin.current',
      patterns: ['取消置顶当前项目', '取消当前项目置顶', 'unpin current project', 'unpin this project'],
      target: 'page.current',
      actionId: projectPinAction.id,
      params: { pinned: false },
    },
    {
      id: 'project.pin.by-label',
      patterns: ['置顶{project}项目', '把{project}项目置顶', 'pin {project} project'],
      target: { kind: 'entity', entityType: 'project', slot: 'project', by: 'labelOrIndex' },
      actionId: projectPinAction.id,
      params: { pinned: true },
    },
    {
      id: 'project.unpin.by-label',
      patterns: ['取消置顶{project}项目', '取消{project}项目置顶', 'unpin {project} project'],
      target: { kind: 'entity', entityType: 'project', slot: 'project', by: 'labelOrIndex' },
      actionId: projectPinAction.id,
      params: { pinned: false },
    },
    {
      id: 'thread.switch',
      patterns: ['打开{thread}对话', '切换到{thread}对话', '进入{thread}对话', '打开{thread}聊天', '切换到{thread}聊天', 'open {thread} thread', 'switch to {thread} thread', 'open {thread} chat', 'switch to {thread} chat'],
      target: { kind: 'entity', entityType: 'thread', slot: 'thread', by: 'labelOrIndex' },
      actionId: threadSwitchAction.id,
    },
    {
      id: 'settings.describe.models',
      patterns: [
        '模型设置页面有几个模型厂商',
        '现在模型设置页面有几个模型厂商',
        '当前模型设置有几个模型厂商',
        '现在设置了多少模型厂商',
        '现在设置了多少个模型厂商',
        '设置了多少模型厂商',
        '设置了多少个模型厂商',
        '当前设置了多少模型厂商',
        '当前设置了多少个模型厂商',
        '配置了几个模型厂商',
        '配置了多少模型厂商',
        '已经配置了几个模型厂商',
        '已经配置了多少模型厂商',
        '设置里有几个模型厂商',
        '设置里有多少模型厂商',
        '模型厂商数量',
        '现在模型厂商数量',
        '当前模型厂商数量',
        '这里有几个模型厂商',
        '有几个模型厂商',
        '列出模型厂商',
        '模型厂商有哪些',
        '现在配置了哪些模型厂商',
        '设置了哪些模型厂商',
        '已经配置了哪些模型厂商',
        '模型设置摘要',
        '当前模型设置摘要',
        '现在用的是哪个模型',
        '当前用的是哪个模型',
        '现在使用的是哪个模型',
        '当前使用的是哪个模型',
        '当前请求模型是什么',
        '现在请求模型是什么',
        'how many model providers',
        'list model providers',
        'what model am i using',
        'which model is active',
        'show active model',
        'show model settings summary',
        'summarize model settings',
      ],
      target: 'page.current',
      actionId: settingsDescribeAction.id,
      params: { topic: 'models' },
    },
    {
      id: 'settings.describe.current',
      patterns: [
        '当前页面有什么',
        '这里有什么',
        '描述当前页面',
        '总结当前页面',
        '读取当前页面',
        'describe current page',
        'summarize current page',
        'what is on this page',
      ],
      target: 'page.current',
      actionId: settingsDescribeAction.id,
      params: { topic: 'current' },
    },
    {
      id: 'settings.describe.controls',
      patterns: [
        '还有多少控件没有实现',
        '还有多少控件没实现',
        '还有多少控件没接入',
        '还有多少控件没有接入',
        '多少控件没接入omni',
        '多少控件没有接入omni',
        'omni 控件接入情况',
        'omni控件接入情况',
        '控件接入情况',
        '控件实现情况',
        '多模态控件覆盖情况',
        '多模态交互覆盖情况',
        'how many controls are missing omni',
        'omni control coverage',
        'show omni control coverage',
      ],
      target: 'page.current',
      actionId: settingsDescribeAction.id,
      params: { topic: 'controls' },
    },
    {
      id: 'system.openUrl.google',
      patterns: [
        '打开 Google 页面',
        '打开Google页面',
        '打开 google 页面',
        '打开google页面',
        '打开谷歌页面',
        '访问 Google',
        '访问Google',
        '访问谷歌',
        'open Google',
        'open google',
        'open Google page',
        'open google page',
        'go to Google',
        'go to google',
      ],
      target: 'page.current',
      actionId: systemOpenUrlAction.id,
      params: { url: 'https://www.google.com/' },
    },
    {
      id: 'settings.open.general',
      patterns: ['打开设置', '进入设置', '全局设置', '打开模型设置', '进入模型设置', '配置模型', 'open settings', 'open model settings', 'configure model', 'open general settings'],
      target: 'page.current',
      actionId: settingsOpenAction.id,
      params: { category: 'general' },
    },
    {
      id: 'settings.open.search',
      patterns: [
        '打开搜索设置',
        '进入搜索设置',
        '配置搜索',
        '配置搜索设置',
        '打开全局搜索设置',
        '打开全局设置的搜索页面',
        '打开 WebSearch 设置',
        '打开websearch设置',
        '配置 WebSearch',
        '配置websearch',
        'open search settings',
        'configure search',
        'open global search settings',
        'open WebSearch settings',
        'configure WebSearch',
      ],
      target: 'page.current',
      actionId: settingsOpenAction.id,
      params: { category: 'search' },
    },
    {
      id: 'settings.open.mcp',
      patterns: ['打开MCP设置', '打开 mcp 设置', '进入MCP设置', '进入 mcp 设置', '配置 MCP', '配置mcp', 'open MCP settings', 'configure MCP'],
      target: 'page.current',
      actionId: settingsOpenAction.id,
      params: { category: 'mcp' },
    },
    {
      id: 'settings.open.skills',
      patterns: ['打开技能设置', '进入技能设置', '项目技能设置', '打开 Skills 设置', '打开skills设置', 'open skill settings', 'open skills settings', 'project skill settings'],
      target: 'page.current',
      actionId: settingsOpenAction.id,
      params: { category: 'skills' },
    },
    {
      id: 'settings.open.agent',
      patterns: ['打开 Agent 设置', '打开Agent设置', '打开 Agent Mode 设置', '打开Agent Mode设置', '打开智能体设置', '打开项目 Agent 设置', '进入 Agent 模式设置', 'open Agent settings', 'open Agent Mode settings', 'open project Agent settings'],
      target: 'page.current',
      actionId: settingsOpenAction.id,
      params: { category: 'agent' },
    },
    {
      id: 'settings.open.updates',
      patterns: ['打开更新设置', '进入更新设置', '检查更新', '打开版本更新设置', 'open update settings', 'check for updates', 'open version settings'],
      target: 'page.current',
      actionId: settingsOpenAction.id,
      params: { category: 'updates' },
    },
    {
      id: 'settings.open.developer',
      patterns: ['打开开发者设置', '进入开发者设置', '打开开发设置', '打开调试设置', 'open developer settings', 'open debug settings'],
      target: 'page.current',
      actionId: settingsOpenAction.id,
      params: { category: 'developer' },
    },
    {
      id: 'search.open.all',
      patterns: ['打开搜索', '打开全局搜索', '打开搜索窗口', '搜索当前项目', '全局搜索', 'open search', 'open global search', 'open search window', 'search current project'],
      target: 'page.current',
      actionId: searchOpenAction.id,
      params: { scope: 'all' },
    },
    {
      id: 'search.open.files',
      patterns: ['搜索文件', '打开文件搜索', '搜索项目文件', '查找文件', 'search files', 'open file search', 'find files'],
      target: 'page.current',
      actionId: searchOpenAction.id,
      params: { scope: 'files' },
    },
    {
      id: 'search.open.chats',
      patterns: ['搜索对话', '打开对话搜索', '查找对话', '搜索聊天', 'search chats', 'search threads', 'open chat search'],
      target: 'page.current',
      actionId: searchOpenAction.id,
      params: { scope: 'chats' },
    },
    {
      id: 'search.open.messages',
      patterns: ['搜索消息', '打开消息搜索', '查找消息', '搜索聊天记录', 'search messages', 'open message search', 'search chat history'],
      target: 'page.current',
      actionId: searchOpenAction.id,
      params: { scope: 'messages' },
    },
    {
      id: 'search.open.memory',
      patterns: ['搜索记忆', '打开记忆搜索', '搜索项目记忆', '搜索知识', 'search memory', 'open memory search', 'search knowledge'],
      target: 'page.current',
      actionId: searchOpenAction.id,
      params: { scope: 'memory' },
    },
    {
      id: 'search.open.skills',
      patterns: ['搜索技能', '打开技能搜索', '查找技能', 'search skills', 'open skill search', 'find skills'],
      target: 'page.current',
      actionId: searchOpenAction.id,
      params: { scope: 'skills' },
    },
    {
      id: 'search.open.tasks',
      patterns: ['搜索任务', '打开任务搜索', '查找任务', 'search tasks', 'open task search', 'find tasks'],
      target: 'page.current',
      actionId: searchOpenAction.id,
      params: { scope: 'tasks' },
    },
    {
      id: 'sidebar.collapse',
      patterns: ['收起侧栏', '隐藏侧栏', '折叠侧栏', 'collapse sidebar', 'hide sidebar'],
      target: 'page.current',
      actionId: sidebarSetAction.id,
      params: { collapsed: true },
    },
    {
      id: 'sidebar.expand',
      patterns: ['展开侧栏', '显示侧栏', '打开侧栏', 'expand sidebar', 'show sidebar', 'open sidebar'],
      target: 'page.current',
      actionId: sidebarSetAction.id,
      params: { collapsed: false },
    },
    {
      id: 'side-panel.open.files',
      patterns: ['打开文件面板', '打开文件树', '显示文件树', '打开项目文件', 'open file panel', 'open file tree', 'show file tree', 'open project files'],
      target: 'page.current',
      actionId: sidePanelOpenAction.id,
      params: { panel: 'files', open: true },
    },
    {
      id: 'side-panel.close',
      patterns: ['关闭文件面板', '关闭文件树', '关闭辅助面板', 'close file panel', 'close file tree', 'close side panel'],
      target: 'page.current',
      actionId: sidePanelOpenAction.id,
      params: { panel: 'files', open: false },
    },
    {
      id: 'agent-status.open',
      patterns: ['打开 Agent 状态', '打开Agent状态', '显示 Agent 状态', '打开状态面板', 'open Agent status', 'show Agent status', 'open status panel'],
      target: 'page.current',
      actionId: agentStatusOpenAction.id,
      params: { refresh: false },
    },
    {
      id: 'agent-status.refresh',
      patterns: ['刷新 Agent 状态', '刷新Agent状态', '重新检查 Agent 状态', 'refresh Agent status', 'recheck Agent status'],
      target: 'page.current',
      actionId: agentStatusOpenAction.id,
      params: { refresh: true },
    },
    {
      id: 'composer.setText',
      patterns: ['输入{text}', '把输入框设为{text}', '在输入框输入{text}', 'type {text}', 'set composer to {text}', 'write {text}'],
      target: 'page.current',
      actionId: composerSetTextAction.id,
      params: { text: '$text' },
    },
    {
      id: 'composer.send.current',
      patterns: ['发送', '发送消息', '提交消息', 'send', 'send message', 'submit message'],
      target: 'page.current',
      actionId: composerSendAction.id,
    },
    {
      id: 'composer.send.text',
      patterns: ['发送消息{text}', '发送{text}', 'send message {text}', 'send {text}'],
      target: 'page.current',
      actionId: composerSendAction.id,
      params: { text: '$text' },
    },
    {
      id: 'thread.archive.current',
      patterns: ['归档当前对话', '归档这个对话', '关闭当前对话', 'archive current thread', 'archive this thread', 'close current thread'],
      target: 'page.current',
      actionId: threadArchiveAction.id,
    },
    {
      id: 'thread.archive.by-label',
      patterns: ['归档{thread}对话', '关闭{thread}对话', 'archive {thread} thread', 'close {thread} thread'],
      target: { kind: 'entity', entityType: 'thread', slot: 'thread', by: 'labelOrIndex' },
      actionId: threadArchiveAction.id,
    },
    {
      id: 'thread.pin.current',
      patterns: ['置顶当前对话', '置顶这个对话', '把当前对话置顶', 'pin current thread', 'pin this thread', 'pin current chat'],
      target: 'page.current',
      actionId: threadPinAction.id,
      params: { pinned: true },
    },
    {
      id: 'thread.unpin.current',
      patterns: ['取消置顶当前对话', '取消置顶这个对话', '取消当前对话置顶', 'unpin current thread', 'unpin this thread', 'unpin current chat'],
      target: 'page.current',
      actionId: threadPinAction.id,
      params: { pinned: false },
    },
    {
      id: 'thread.pin.by-label',
      patterns: ['置顶{thread}对话', '把{thread}对话置顶', 'pin {thread} thread', 'pin {thread} chat'],
      target: { kind: 'entity', entityType: 'thread', slot: 'thread', by: 'labelOrIndex' },
      actionId: threadPinAction.id,
      params: { pinned: true },
    },
    {
      id: 'thread.unpin.by-label',
      patterns: ['取消置顶{thread}对话', '取消{thread}对话置顶', 'unpin {thread} thread', 'unpin {thread} chat'],
      target: { kind: 'entity', entityType: 'thread', slot: 'thread', by: 'labelOrIndex' },
      actionId: threadPinAction.id,
      params: { pinned: false },
    },
    {
      id: 'task-card.open.current',
      patterns: ['打开任务卡', '打开任务卡片', '新建任务卡', '新增任务卡', 'open task card', 'new task card'],
      target: 'page.current',
      actionId: taskCardOpenAction.id,
    },
    {
      id: 'task-card.open.by-label',
      patterns: ['打开{card}任务卡', '打开{card}卡片', '查看{card}任务卡', 'open {card} task card', 'open {card} card'],
      target: { kind: 'entity', entityType: 'task-card', slot: 'card', by: 'labelOrIndex' },
      actionId: taskCardOpenAction.id,
    },
    {
      id: 'task-card.refresh.current',
      patterns: ['刷新任务卡', '刷新项目首页任务卡', '刷新卡片', '刷新首页卡片', 'refresh task cards', 'refresh project home cards', 'refresh cards'],
      target: 'page.current',
      actionId: taskCardRefreshAction.id,
    },
    {
      id: 'task-card.refresh.by-label',
      patterns: ['刷新{card}任务卡', '刷新{card}卡片', 'refresh {card} task card', 'refresh {card} card'],
      target: { kind: 'entity', entityType: 'task-card', slot: 'card', by: 'labelOrIndex' },
      actionId: taskCardRefreshAction.id,
    },
    {
      id: 'skill.run',
      patterns: ['运行{skillName}技能', '执行{skillName}技能', '启动{skillName}技能', '运行技能{skillName}', '执行技能{skillName}', 'run {skillName} skill', 'start {skillName} skill', 'run skill {skillName}'],
      target: 'page.current',
      actionId: skillRunAction.id,
      params: { skillName: '$skillName' },
    },
    {
      id: 'model.switch',
      patterns: ['切换到{modelName}', '切换模型到{modelName}', '使用{modelName}模型', 'switch to {modelName}', 'switch model to {modelName}', 'use {modelName} model'],
      target: 'page.current',
      actionId: modelSwitchAction.id,
      params: { modelName: '$modelName' },
    },
    {
      id: 'mcp.disable',
      patterns: ['关掉这个项目的{serverName}', '关闭这个项目的{serverName}', '禁用这个项目的{serverName}', 'disable {serverName} for this project', 'turn off {serverName} for this project'],
      target: 'page.current',
      actionId: mcpToggleAction.id,
      params: { serverName: '$serverName', enabled: false },
    },
    {
      id: 'mcp.enable',
      patterns: ['打开这个项目的{serverName}', '启用这个项目的{serverName}', 'enable {serverName} for this project', 'turn on {serverName} for this project'],
      target: 'page.current',
      actionId: mcpToggleAction.id,
      params: { serverName: '$serverName', enabled: true },
    },
  ],
  llm: {
    localFastPath: {
      mode: 'allowlist',
      minConfidence: 0.68,
      allowDomainActions: true,
      allowPrimitiveActions: false,
      actionIds: [
        'app.navigate',
        'project.switch',
        'project.pin',
        'thread.switch',
        'thread.pin',
        'thread.new',
        'settings.open',
        'settings.describe',
        'search.open',
        'sidebar.set',
        'side-panel.open',
        'agent-status.open',
        'composer.setText',
        'composer.send',
        'task-card.open',
        'task-card.refresh',
        'skill.run',
      ],
    },
    modelActionPolicy: {
      mode: 'allowlist',
      minConfidence: 0.7,
      allowDomainActions: true,
      allowPrimitiveActions: false,
      actionIds: [
        'app.navigate',
        'project.switch',
        'project.pin',
        'thread.switch',
        'thread.pin',
        'thread.new',
        'settings.open',
        'settings.describe',
        'search.open',
        'sidebar.set',
        'side-panel.open',
        'agent-status.open',
        'composer.setText',
        'composer.send',
        'task-card.open',
        'task-card.refresh',
        'skill.run',
        'model.switch',
        'mcp.toggle',
        'thread.archive',
        'system.openUrl',
        'system.openApp',
      ],
      requireConfirmationForRisk: ['medium', 'high'],
    },
  },
})

const modelResolverId = 'agentos-claude-sdk'

// Fusion boosts visible targets. Apply the raw model threshold before that
// boost, and reject conflicting IDs before an action can remap its params.
function checkModelProposal(input: LlmResolverInput, action: string | undefined, targetId: string | undefined,
  params: Record<string, unknown> | undefined, confidence: number) {
  const policy = agentOsMultimodalConfig.llm?.modelActionPolicy
  const spec = action ? input.snapshot.actionSpecs[action] : undefined
  if (!action || !spec?.modelCallable || !policy?.actionIds?.includes(action) ||
      !Number.isFinite(confidence) || confidence < (policy.minConfidence ?? 0.7)) throw new Error('invalid_proposal')
  const type = spec.attachTo?.entityType
  if (!type) return
  const key = type === 'project' ? 'projectId' : type === 'thread' ? 'threadId' : 'taskCardId'
  const target = input.snapshot.visibleObjects.find((item) => item.id === targetId)
  if (target?.entity && params?.[key] !== undefined && params[key] !== target.entity.id) throw new Error('conflicting_target')
}

// omni-ui's legacy needs_clarification format contains target IDs only. Keep
// each ranked candidate's own action and slots through the legacy adapter.
function modelChoices(output: unknown, input: LlmResolverInput): ResolvedInteraction[] | undefined {
  const hypotheses = normalizeLlmHypotheses(output, input.utterance, modelResolverId)
  if (!hypotheses.length) {
    const candidate = normalizeLlmOutput(output, input.utterance, modelResolverId)
    if (candidate.status === 'resolved' || candidate.status === 'needs_clarification') {
      const options = candidate.targetCandidates ?? [{ id: candidate.targetId, confidence: candidate.confidence }]
      for (const item of options) checkModelProposal(input, candidate.actionId, item.id, candidate.params, item.confidence)
    }
    return
  }
  for (const item of hypotheses) {
    if (item.missingSlots?.length) throw new Error('missing_slots')
    const targetId = item.targetReference.kind === 'explicit_id' ? item.targetReference.objectId : undefined
    checkModelProposal(input, item.actionHint, targetId, item.slots, item.confidence)
  }
  const ranked = rankInteractionCandidates(input.snapshot, hypotheses)
  if (ranked.status !== 'needs_clarification') return
  return ranked.candidates.filter((item) => !item.rejected && !!item.actionId && !item.primitiveAction)
    .map((item, index) => ({
      status: 'resolved' as const, utterance: input.utterance, resolverId: modelResolverId + ':' + index,
      confidence: hypotheses.find((hypothesis) => hypothesis.id === item.hypothesisId)?.confidence ?? 0,
      targetId: item.targetId, actionId: item.actionId, params: item.params,
    }))
}

// Fusion can collapse provider failures into the same not-found result as a bad
// target. Keep only the failure category for this turn, never the prompt/error.
const failures = new Map<string, 'provider_unconfigured' | 'intent_failed'>()

export const agentOsLlmResolver: IntentResolver = {
  id: modelResolverId,
  kind: 'model',
  async resolve(context) {
    let choices: ResolvedInteraction[] | undefined
    const bridge = createLlmResolver({
      id: modelResolverId,
      async complete(input) {
        const resolveIntent = window.desktop?.resolveOmniIntent
        if (!resolveIntent) throw new Error('provider_unconfigured')
        const result = await resolveIntent({ utterance: input.utterance, prompt: createAgentOsIntentPrompt(input) })
        if (!result.ok) throw new Error(result.code)
        const output = normalizeAgentOsIntentOutputForPageActions(result.content, input.snapshot)
        choices = modelChoices(output, input)
        return output
      },
    })
    const result = await bridge.resolve(context)
    if (choices && !Array.isArray(result) && result.status === 'needs_clarification') return choices
    if (context.turnId && !context.signal?.aborted && !Array.isArray(result) && result.status === 'unsupported' &&
        (result.reason === 'provider_unconfigured' || result.reason === 'intent_failed')) {
      failures.set(context.turnId, result.reason)
      if (failures.size > 16) failures.delete(failures.keys().next().value!)
    }
    return result
  },
}

export function takeIntentFailure(turnId?: string) {
  if (!turnId) return
  const failure = failures.get(turnId)
  failures.delete(turnId)
  return failure
}

// Only semantic, voice-addressable metadata leaves the renderer. Never forward input
// values, path aliases, raw DOM state, credentials, or the local settings object.
const intentStateKeys = ['index', 'active', 'disabled', 'enabled', 'archived', 'running', 'projectId',
  'activeProjectId', 'activeThreadId', 'activeViewId', 'settingsCategory', 'providerCount', 'configuredProviderCount']

function intentObject(object: LlmResolverInput['snapshot']['visibleObjects'][number]) {
  return {
    id: object.id,
    role: object.role,
    label: object.label,
    entity: object.entity && { type: object.entity.type, id: object.entity.id },
    state: Object.fromEntries(Object.entries(object.state ?? {}).filter(([key, value]) =>
      intentStateKeys.includes(key) && ['boolean', 'number', 'string'].includes(typeof value))),
    actions: object.actions,
  }
}

export function createAgentOsIntentPrompt(input: LlmResolverInput): string {
  const pageActionTargetId = input.snapshot.page?.id
  return JSON.stringify(
    {
      utterance: input.utterance,
      pageActionTargetId,
      snapshot: {
        page: input.snapshot.page && intentObject(input.snapshot.page),
        visibleObjects: input.snapshot.visibleObjects
          .filter((object) => object.state?.sensitive !== true && (object.entity || object.actions?.length))
          .map(intentObject),
        actionSpecs: Object.fromEntries(
          Object.entries(input.snapshot.actionSpecs).map(([id, action]) => [
            id,
            {
              id,
              title: action.title,
              description: action.description,
              risk: action.risk,
              executeScope: action.executeScope,
              attachTo: action.attachTo,
              modelCallable: action.modelCallable,
            },
          ]),
        ),
      },
      schema: input.schema,
      guidance: [
        'Return one JSON object only.',
        'Use actionId values exactly as listed in actionSpecs.',
        'Use pageActionTargetId only for page-only actions. For a named project, thread or task card always use its visible object id. Never substitute the active object for a missing or ambiguous name.',
        'If you return hypotheses for those page actions, set targetReference to {"kind":"explicit_id","objectId":pageActionTargetId}.',
        'Do not use website names or application names as targetReference; put them only in params.',
        'For system.openApp, infer app-launch requests and put only the app name in params.appName.',
        'For system.openUrl, infer website/page/navigation requests and put a full http(s) URL or recognizable website name in params.url.',
        'For app.navigate, put params.view as home or docs.',
        'For settings.open, put params.category as general, search, mcp, skills, updates, agent, or developer.',
        'For settings.describe, use topic models when the user asks how many model providers, what model providers exist, or to summarize model settings; use topic controls when the user asks how many controls are missing omni or asks about multimodal control coverage; use topic current for generic page summary questions.',
        'For search.open, put params.scope as all, files, chats, messages, memory, skills, or tasks. If specified, preserve the exact search text in params.query.',
        'For sidebar.set, put params.collapsed as true or false.',
        'For project.pin or thread.pin, put params.pinned as true to pin and false to unpin.',
        'For skill.run, put the visible skill title, command, or relative path in params.skillName.',
        'For model.switch, put the model label or id in params.modelName.',
        'For mcp.toggle, put params.serverName and params.enabled.',
      ],
    },
    null,
    2,
  )
}
