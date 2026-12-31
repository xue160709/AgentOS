import type { ChatStepEvent, ClaudeChatEvent, SubagentEvent } from './claude-chat-types'
import type {
  AgentStep, ChatSubagentItem, ChatActivityItem, ChatContextCompactionItem, ChatFileDiffItem, ChatMessageItem, ChatState,
  ChatTaskItem, ChatTaskState, ChatThinkingItem, ChatToolItem, TranscriptItem,
} from './components/types'

export type ChatRunEventFoldContext = { now?: number; requestStartedAt?: number; assistantMessageId?: string; fallbackModel?: string; stoppedBody?: string }
export type ProjectChatFoldState = { chatState: ChatState; terminalRequestIds: readonly string[] }
const isTerminal = (event: ClaudeChatEvent): event is Extract<ClaudeChatEvent, { type: 'result' | 'error' | 'cancelled' }> => event.type === 'result' || event.type === 'error' || event.type === 'cancelled'

/** Folds an event only after its caller has resolved the target project/run/thread. */
export function reduceProjectChatEvent(state: ProjectChatFoldState, event: ClaudeChatEvent, context: ChatRunEventFoldContext = {}): ProjectChatFoldState {
  if (state.terminalRequestIds.includes(event.requestId)) return state
  const chatState = foldChatRunEvent(state.chatState, event, context)
  return isTerminal(event) ? { chatState, terminalRequestIds: [...state.terminalRequestIds, event.requestId] } : { ...state, chatState }
}

/** A stopped tool cannot keep working. Preserve unfinished steps for the next turn. */
export function settleInactiveTasks(tasks: ChatTaskState | undefined): ChatTaskState | undefined {
  if (!tasks?.items.some(item => item.status === 'in_progress')) return tasks
  return { ...tasks, items: tasks.items.map(item => item.status === 'in_progress'
    ? { ...item, status: 'pending', activeForm: undefined } : item) }
}

export function foldChatRunEvent(prev: ChatState, event: ClaudeChatEvent, context: ChatRunEventFoldContext = {}): ChatState {
  const now = context.now ?? Date.now(), started = context.requestStartedAt ?? now
  if (event.type === 'session_start') return { ...prev, sessionId: event.sessionId, sessionBackendId: event.backendId ?? prev.sessionBackendId ?? 'claude-code', model: event.model || context.fallbackModel || prev.model, cwd: event.cwd }
  if (event.type === 'subagent') return foldSubagent(prev, event, now)
  if (event.type === 'assistant_delta') {
    if (!event.text) return prev
    const index = prev.items.findIndex(item => item.type === 'message' && item.role === 'assistant' &&
      (item.id === event.messageId || item.id === context.assistantMessageId))
    const items = [...prev.items]
    if (index >= 0) {
      const item = items[index] as ChatMessageItem
      if (event.blockId && item.blockId && event.blockId !== item.blockId) {
        // A late chunk for an earlier block must not replace the visible answer.
        const prior = items.findLastIndex(step => step.type === 'commentary' &&
          step.requestId === event.requestId && step.blockId === event.blockId)
        const note = items[prior]
        if (note?.type === 'commentary') {
          items[prior] = { ...note, content: note.content + event.text }
          return { ...prev, items }
        }
      }
      // 有的 CLI 在多段思考之间复用消息编号。以真实步骤为边界，连续文本增量仍合并。
      const interrupted = index < items.length - 1 && items.slice(index + 1).some(step =>
        (step.type === 'thinking' || step.type === 'tool' || step.type === 'subagent') && step.requestId === event.requestId)
      if (item.content && (interrupted || (event.blockId && item.blockId && item.blockId !== event.blockId))) {
        items[index] = { type: 'commentary', requestId: event.requestId, id: `note:${event.requestId}:${index}`, content: item.content,
          ...(item.blockId ? { blockId: item.blockId } : {}) }
      } else {
        const next: ChatMessageItem = { ...item, id: event.messageId, ...(event.blockId ? { blockId: event.blockId } : {}),
          content: item.content + event.text, status: 'streaming', startedAt: item.startedAt ?? started }
        if (item.content || index === items.length - 1) items[index] = next
        else { items.splice(index, 1); items.push(next) }
        return { ...prev, items }
      }
    }
    items.push({ type: 'message', id: event.messageId, ...(event.blockId ? { blockId: event.blockId } : {}), role: 'assistant', content: event.text,
      status: 'streaming', createdAt: started, startedAt: started })
    return { ...prev, items }
  }
  if ((event.type === 'tool_update' || event.type === 'tool_done') && event.permissionOnly) {
    // 宿主审批只带裸调用号，不能据此创建工具，也不能在多个同号工具间猜测归属。
    const matches = (step: TranscriptItem) => step.type === 'tool' && step.requestId === event.requestId &&
      step.toolUseId === event.toolUseId && step.status === 'running'
    const owners = prev.items.filter(item => matches(item) || (item.type === 'subagent' &&
      item.requestId === event.requestId && item.status === 'running' && item.steps.some(matches)))
    if (owners.length !== 1) return prev
    const owner = owners[0]
    if (owner.type === 'subagent') return foldSubagent(prev, {
      type: 'subagent', requestId: event.requestId, agentKey: owner.agentKey, step: event,
    }, now)
  }
  if (event.type === 'thinking_start' || event.type === 'thinking_delta' || event.type === 'thinking_done' ||
      event.type === 'tool_start' || event.type === 'tool_update' || event.type === 'tool_done') {
    return { ...prev, items: foldStep(prev.items, event, now) }
  }
  if (event.type === 'task_create') return applyTaskCreateEvent(prev, event, now)
  if (event.type === 'task_update') return applyTaskUpdateEvent(prev, event, now)
  if (event.type === 'task_list') return applyTaskListEvent(prev, event, now)
  if (event.type === 'agent_activity') return foldActivity(prev, event)
  if (event.type === 'context_compaction') return foldCompaction(prev, event, now)
  if (event.type === 'file_diff') return foldDiff(prev, event)
  if (event.type === 'file_rewind_result') return foldRewind(prev, event)
  if (isTerminal(event) && prev.tasks && (!prev.tasks.requestId || prev.tasks.requestId === event.requestId)) {
    prev = { ...prev, tasks: settleInactiveTasks(prev.tasks) }
  }
  if (event.type === 'result' && event.compactSummary) {
    const items = prev.items.filter(item => !(item.type === 'message' && item.role === 'assistant' &&
      (item.id === 'assistant-' + event.requestId || item.id === context.assistantMessageId) && !item.content.trim()))
    return foldCompaction({ ...prev, items, sessionId: undefined, sessionBackendId: undefined }, {
      type: 'context_compaction', requestId: event.requestId, compactionId: 'handoff-' + event.requestId,
      status: 'done', trigger: 'manual', summary: event.compactSummary,
    }, now)
  }
  if (event.type === 'result') return { ...prev, sessionId: event.sessionId, items: completeAssistantMessage(finalizeBlock(prev.items, event, context.assistantMessageId), event.requestId, context.assistantMessageId, event.result, 'done', started, now) }
  if (event.type === 'error') { const shouldClearSession = event.code === 'session_missing' || ((event.code === 'cli_error' || event.code === 'sdk_error') && event.message.includes('No conversation found with session ID')); return { ...prev, sessionId: shouldClearSession ? undefined : prev.sessionId, sessionBackendId: shouldClearSession ? undefined : prev.sessionBackendId, items: completeAssistantMessage(prev.items, event.requestId, context.assistantMessageId, event.message, 'error', started, now) } }
  if (event.type === 'cancelled') return { ...prev, items: completeAssistantMessage(prev.items, event.requestId, context.assistantMessageId, context.stoppedBody ?? '', 'cancelled', started, now) }
  return prev
}

// 主对话和子任务共用同一套分块规则。每次请求独立编号，允许只带结果的快照。
function foldStep(items: AgentStep[], event: ChatStepEvent, now: number): AgentStep[]
function foldStep(items: TranscriptItem[], event: ChatStepEvent, now: number): TranscriptItem[]
function foldStep(items: TranscriptItem[], event: ChatStepEvent, now: number): TranscriptItem[] {
  const { requestId } = event
  if (event.type === 'assistant_delta') {
    const last = items[items.length - 1]
    const suffix = ':' + (event.blockId || event.messageId)
    if (last?.type === 'commentary' && last.id === 'note:' + requestId + ':' + (items.length - 1) + suffix) {
      return replaceAt(items, items.length - 1, { ...last, content: last.content + event.text })
    }
    const id = 'note:' + requestId + ':' + items.length + suffix
    return [...items, { type: 'commentary', id, requestId, content: event.text }]
  }
  if ('thinkingId' in event) {
    const { thinkingId } = event
    const index = items.findIndex(item => item.type === 'thinking' && item.requestId === requestId && item.thinkingId === thinkingId)
    const prev = items[index] as ChatThinkingItem | undefined
    if (prev && prev.status !== 'running') {
      if (prev.status === 'done' && event.type === 'thinking_done' && event.content?.startsWith(prev.content) &&
          event.content.length > prev.content.length) return replaceAt(items, index, { ...prev, content: event.content })
      return items
    }
    if (!prev && event.type === 'thinking_done') return items
    const startedAt = prev?.startedAt ?? now
    const item: ChatThinkingItem = {
      type: 'thinking', id: prev?.id ?? `thinking:${requestId}:${thinkingId}`, requestId, thinkingId,
      title: event.type === 'thinking_start' ? event.title : prev?.title ?? 'Think',
      summary: event.type === 'thinking_start' ? event.summary : prev?.summary,
      content: event.type === 'thinking_done' && event.content?.startsWith(prev?.content ?? '') ? event.content
        : (prev?.content ?? '') + (event.type === 'thinking_delta' ? event.text : ''),
      status: event.type === 'thinking_done' ? 'done' : 'running', startedAt,
      durationMs: event.type === 'thinking_done' ? event.durationMs ?? Math.max(0, now - startedAt) : undefined,
    }
    return replaceAt(items, index < 0 ? items.length : index, item)
  }
  const { toolUseId } = event
  const index = items.findIndex(item => item.type === 'tool' && item.requestId === requestId && item.toolUseId === toolUseId)
  const prev = items[index] as ChatToolItem | undefined
  const startedAt = prev?.startedAt ?? now
  const finished = prev && prev.status !== 'running'
  // 既保留先到的拒绝，也接受后到的输入、输出补全，不能把终态改回运行中。
  const item: ChatToolItem = {
    type: 'tool', id: prev?.id ?? `tool:${requestId}:${toolUseId}`, requestId, toolUseId,
    name: event.name || prev?.name || 'Tool',
    inputPreview: ('inputPreview' in event && event.inputPreview) || prev?.inputPreview || '',
    detail: finished ? prev.detail : event.type === 'tool_done' ? event.detail : ('detail' in event && event.detail) || prev?.detail,
    output: ('output' in event ? event.output : undefined) ?? prev?.output,
    status: finished ? prev.status : event.type === 'tool_done' ? event.status : 'running',
    startedAt, durationMs: event.type === 'tool_done' ? event.durationMs ?? prev?.durationMs ?? Math.max(0, now - startedAt) : prev?.durationMs,
  }
  return replaceAt(items, index < 0 ? items.length : index, item)
}

function stopStep<T extends TranscriptItem>(item: T, now: number, failed: boolean): T {
  if ((item.type === 'tool' || item.type === 'thinking') && item.status === 'running') {
    return { ...item, status: failed ? 'error' : 'cancelled', durationMs: Math.max(0, now - (item.startedAt ?? now)) }
  }
  return item
}

function foldSubagent(prev: ChatState, event: SubagentEvent, now: number): ChatState {
  const { requestId, agentKey } = event
  const index = prev.items.findIndex(item => item.type === 'subagent' && item.requestId === requestId && item.agentKey === agentKey)
  const current = prev.items[index] as ChatSubagentItem | undefined
  const startedAt = current?.startedAt ?? now
  const status = current && current.status !== 'running' ? current.status : event.status ?? 'running'
  let steps = current?.steps ?? []
  // 父端可能先报告成功，随后才收到同一个子流的正文及工具快照。取消或失败后保持冻结。
  if (current && (current.status === 'cancelled' || current.status === 'error')) return prev
  if (event.step && event.step.requestId === requestId) {
    steps = foldStep(steps, event.step, now)
  }
  if (status !== 'running' && !event.step) steps = steps.map(step => stopStep(step, now, status === 'error'))
  const keepReply = current?.result && !current.summaryOnly && event.summaryOnly
  const item: ChatSubagentItem = {
    type: 'subagent', id: `agent:${requestId}:${agentKey}`, requestId, agentKey, status, startedAt, steps,
    parentKey: event.parentKey ?? current?.parentKey, title: event.title || current?.title, task: event.task || current?.task,
    result: keepReply ? current.result : event.result || current?.result,
    summaryOnly: keepReply ? false : event.summaryOnly ?? (event.result ? false : current?.summaryOnly),
    durationMs: current?.durationMs ?? (status === 'running' ? undefined : Math.max(0, now - startedAt)),
  }
  return { ...prev, items: replaceAt(prev.items, index < 0 ? prev.items.length : index, item) }
}

function foldActivity(prev: ChatState, event: Extract<ClaudeChatEvent, { type: 'agent_activity' }>): ChatState {
  const index = prev.items.findIndex((item) => item.type === 'activity' && item.id === event.activityId)
  if (index >= 0) { const item = prev.items[index] as ChatActivityItem; return { ...prev, items: replaceAt(prev.items, index, { ...item, requestId: item.requestId ?? event.requestId, title: event.title, status: event.status, detail: event.detail, preview: event.preview ?? item.preview }) } }
  return { ...prev, items: [...prev.items, { type: 'activity', id: event.activityId, requestId: event.requestId, title: event.title, status: event.status, detail: event.detail, preview: event.preview }] }
}

function foldCompaction(prev: ChatState, event: Extract<ClaudeChatEvent, { type: 'context_compaction' }>, now: number): ChatState {
  const index = prev.items.findIndex((item) => item.type === 'context_compaction' && item.id === event.compactionId)
  if (index >= 0) { const item = prev.items[index] as ChatContextCompactionItem; return { ...prev, items: replaceAt(prev.items, index, { ...item, requestId: item.requestId ?? event.requestId, status: event.status, trigger: event.trigger ?? item.trigger, preTokens: event.preTokens ?? item.preTokens, postTokens: event.postTokens ?? item.postTokens, durationMs: event.durationMs ?? item.durationMs, preservedMessageCount: event.preservedMessageCount ?? item.preservedMessageCount, summary: event.summary ?? item.summary, error: event.error ?? item.error, updatedAt: now }) } }
  return { ...prev, items: [...prev.items, { type: 'context_compaction', id: event.compactionId, requestId: event.requestId, status: event.status, trigger: event.trigger ?? 'unknown', preTokens: event.preTokens, postTokens: event.postTokens, durationMs: event.durationMs, preservedMessageCount: event.preservedMessageCount, summary: event.summary, error: event.error, createdAt: now, updatedAt: now }] }
}

function foldDiff(prev: ChatState, event: Extract<ClaudeChatEvent, { type: 'file_diff' }>): ChatState {
  const index = prev.items.findIndex((item) => item.type === 'file_diff' && item.changeSetId === event.changeSetId)
  if (event.replaceFiles && !event.files.length) {
    return index < 0 ? prev : { ...prev, items: prev.items.filter((_, i) => i !== index) }
  }
  if (index >= 0) {
    const item = prev.items[index] as ChatFileDiffItem
    return { ...prev, items: replaceAt(prev.items, index, {
      ...item, threadId: item.threadId ?? event.threadId, checkpointId: event.checkpointId ?? item.checkpointId,
      backendId: event.backendId ?? item.backendId, rewindable: event.rewindable ?? item.rewindable,
      files: event.replaceFiles ? event.files : mergeDiffFiles(item.files, event.files),
      status: item.status === 'reverted' ? item.status : 'captured', detail: undefined,
    }) }
  }
  return { ...prev, items: [...prev.items, { type: 'file_diff', id: event.changeSetId, requestId: event.requestId, threadId: event.threadId, changeSetId: event.changeSetId, checkpointId: event.checkpointId, backendId: event.backendId, rewindable: event.rewindable, files: event.files, status: 'captured' }] }
}

function foldRewind(prev: ChatState, event: Extract<ClaudeChatEvent, { type: 'file_rewind_result' }>): ChatState {
  const index = prev.items.findIndex((item) => item.type === 'file_diff' && (!event.changeSetId || item.changeSetId === event.changeSetId))
  if (index < 0) return prev
  const item = prev.items[index] as ChatFileDiffItem
  return { ...prev, items: replaceAt(prev.items, index, { ...item, status: event.status === 'reverted' ? 'reverted' : 'error', detail: event.detail ?? item.detail }) }
}

/** Only a backend with an explicit terminal block may re-order streamed text. */
function finalizeBlock(items: TranscriptItem[], event: Extract<ClaudeChatEvent, { type: 'result' }>, assistantId?: string) {
  const blockId = event.finalBlockId
  if (!blockId || !event.result) return items
  const current = items.findIndex(item => item.type === 'message' && item.role === 'assistant' &&
    (item.id === 'assistant-' + event.requestId || item.id === assistantId))
  const message = items[current]
  if (message?.type !== 'message' || !message.blockId) return items
  // A tool may split one answer across multiple preview rows. The full terminal
  // receipt replaces all its fragments, leaving other blocks and tools intact.
  const belongs = (row: TranscriptItem) => row.type === 'commentary' &&
    row.requestId === event.requestId && row.blockId === blockId
  if (message.blockId === blockId) {
    const next = message.content === event.result ? items : replaceAt(items, current, { ...message, content: event.result })
    return next.some(belongs) ? next.filter(row => !belongs(row)) : next
  }
  if (!items.some(belongs)) return items
  const next = [...items]
  next[current] = { type:'commentary', requestId:event.requestId, id:'note:' + event.requestId + ':' + current,
    content:message.content, blockId:message.blockId }
  return [...next.filter(row => !belongs(row)), { ...message, blockId, content:event.result }]
}

function completeAssistantMessage(items: TranscriptItem[], requestId: string, assistantMessageId: string | undefined, fallbackContent: string, status: Exclude<ChatMessageItem['status'], 'streaming'>, startedAt: number, completedAt: number): TranscriptItem[] {
  const expectedId = `assistant-${requestId}`
  let found = false
  const mapped = items.map((item): TranscriptItem => {
    if ('requestId' in item && item.requestId === requestId) {
      if (item.type === 'subagent') {
        return { ...item, status: item.status !== 'running' ? item.status : status === 'done' ? 'unavailable' : status,
          durationMs: item.durationMs ?? Math.max(0, completedAt - (item.startedAt ?? startedAt)),
          steps: item.steps.map(step => stopStep(step, completedAt, status === 'error')) }
      }
      if (item.type === 'activity' && item.status === 'running') return { ...item, status: status === 'error' ? 'error' : 'info' }
      if (item.type === 'context_compaction' && item.status === 'running') {
        // 只有压缩完成回执能确认成功。中断或缺少回执时不能让历史一直显示正在压缩。
        return { ...item, status: 'error', updatedAt: completedAt, durationMs: Math.max(0, completedAt - (item.createdAt ?? startedAt)) }
      }
      return stopStep(item, completedAt, status === 'error')
    }
    if (item.type !== 'message' || item.role !== 'assistant' || (item.id !== expectedId && item.id !== assistantMessageId)) return item
    found = true
    const start = item.startedAt ?? startedAt
    const content = !item.content.trim() ? fallbackContent : status === 'error' && fallbackContent && item.content !== fallbackContent
      ? item.content + '\n\n' + fallbackContent : item.content
    return { ...item, content, status, startedAt: start, completedAt, durationMs: Math.max(0, completedAt - start) }
  })
  return found || (status !== 'cancelled' && !fallbackContent.trim()) ? mapped : [...mapped, { type: 'message', id: expectedId, role: 'assistant', content: fallbackContent, status, createdAt: startedAt, startedAt, completedAt, durationMs: Math.max(0, completedAt - startedAt) }]
}

function applyTaskCreateEvent(prev: ChatState, event: Extract<ClaudeChatEvent, { type: 'task_create' }>, now: number): ChatState {
  const tasks = taskStateForRequest(prev, event.requestId, true, now), taskId = event.taskId || `pending:${event.toolUseId}`, index = tasks.items.findIndex((task) => task.id === taskId || task.toolUseId === event.toolUseId), current = index >= 0 ? tasks.items[index] : undefined
  const next: ChatTaskItem = { id: taskId, toolUseId: event.toolUseId, subject: event.subject || current?.subject || taskId, description: event.description ?? current?.description, activeForm: event.activeForm ?? current?.activeForm, status: current?.status ?? 'pending', owner: current?.owner, blocks: current?.blocks, blockedBy: current?.blockedBy, metadata: event.metadata ?? current?.metadata, createdAt: current?.createdAt ?? now, updatedAt: now, order: current?.order ?? tasks.items.length }
  const items = index >= 0 ? replaceAt(tasks.items, index, next) : [...tasks.items, next]; return { ...prev, tasks: { ...tasks, updatedAt: now, items: sortTasks(items) } }
}

function applyTaskUpdateEvent(prev: ChatState, event: Extract<ClaudeChatEvent, { type: 'task_update' }>, now: number): ChatState {
  const tasks = taskStateForRequest(prev, event.requestId, false, now), index = tasks.items.findIndex((task) => task.id === event.taskId), current = index >= 0 ? tasks.items[index] : undefined
  const next: ChatTaskItem = { id: event.taskId, toolUseId: current?.toolUseId ?? event.toolUseId, subject: event.subject ?? current?.subject ?? event.taskId, description: event.description ?? current?.description, activeForm: event.activeForm ?? current?.activeForm, status: event.status ?? current?.status ?? 'pending', owner: event.owner ?? current?.owner, blocks: mergeStringLists(current?.blocks, event.blocks), blockedBy: mergeStringLists(current?.blockedBy, event.blockedBy), metadata: event.metadata ?? current?.metadata, createdAt: current?.createdAt ?? now, updatedAt: now, order: current?.order ?? tasks.items.length }
  const items = index >= 0 ? replaceAt(tasks.items, index, next) : [...tasks.items, next]; return { ...prev, tasks: { ...tasks, updatedAt: now, items: sortTasks(items) } }
}

function applyTaskListEvent(prev: ChatState, event: Extract<ClaudeChatEvent, { type: 'task_list' }>, now: number): ChatState {
  const existing = prev.tasks?.requestId === event.requestId ? prev.tasks.items : [], byId = new Map(existing.map((task) => [task.id, task]))
  const items = event.tasks.map((task, index): ChatTaskItem => { const current = byId.get(task.taskId); return { id: task.taskId, toolUseId: current?.toolUseId, subject: task.subject, description: task.description ?? current?.description, activeForm: task.activeForm ?? current?.activeForm, status: task.status ?? current?.status ?? 'pending', owner: task.owner ?? current?.owner, blocks: task.blocks ?? current?.blocks, blockedBy: task.blockedBy ?? current?.blockedBy, metadata: task.metadata ?? current?.metadata, createdAt: current?.createdAt ?? now, updatedAt: now, order: current?.order ?? index } })
  return { ...prev, tasks: { requestId: event.requestId, updatedAt: now, items: sortTasks(items) } }
}

function taskStateForRequest(prev: ChatState, requestId: string, resetOnNewRequest: boolean, now: number): ChatTaskState { if (!prev.tasks || (resetOnNewRequest && prev.tasks.requestId && prev.tasks.requestId !== requestId)) return { requestId, updatedAt: now, items: [] }; return { ...prev.tasks, requestId, items: [...prev.tasks.items] } }
function replaceAt<T>(items: T[], index: number, item: T): T[] { const next = [...items]; next[index] = item; return next }
function mergeStringLists(current: string[] | undefined, incoming: string[] | undefined): string[] | undefined { return !incoming || incoming.length === 0 ? current : [...new Set([...(current ?? []), ...incoming])] }
function sortTasks(items: ChatTaskItem[]): ChatTaskItem[] { return [...items].sort((a, b) => a.order - b.order || a.createdAt - b.createdAt) }
function mergeDiffFiles(existing: ChatFileDiffItem['files'], incoming: ChatFileDiffItem['files']): ChatFileDiffItem['files'] { const next = [...existing]; for (const file of incoming) { const index = next.findIndex((candidate) => candidate.path === file.path); if (index < 0) { next.push(file); continue }; const previous = next[index]; next[index] = { ...previous, status: previous.status === 'added' ? previous.status : file.status, additions: previous.additions + file.additions, deletions: previous.deletions + file.deletions, hunks: [...previous.hunks, ...file.hunks], truncated: previous.truncated || file.truncated || undefined } }; return next }
