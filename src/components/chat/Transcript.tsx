import { fileNamed, one, useVoiceState, useWorkspaceVoice, voiceEdit, voiceOrdinal, voicePlan, voiceVisible } from '../../multimodal/workspace-voice'
import { submissionNotice, type EditMessageHandler } from '../../chat-recovery'
import { changedEditHint, editRequiresDraft, guardEdit } from '../../chat-preflight'
import { startsWithAddress } from '../../group-intent'
import { parseDraft } from '../../bot-draft'
import { BotDraftCard } from '../bots/BotDraftCard'
import { useBots } from '../bots/BotWorkspace'
import { BotRemember } from '../bots/BotPicker'
import { BotAvatar } from '../bots/BotRail'
/**
 * 会话条目渲染（助手 Markdown、工具卡、思考、活动）。
 * Timeline renderer for messages, tool chips, thinking, and agent activity rows.
 */

import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { GroupSpeaker } from '../collaboration/GroupSpeaker'
import { groupEndMarkers } from '../../group-chat'
import { useLabels } from '../collaboration/labels'
import { IconInline } from '../../icon-inline'
import { useI18n } from '../../i18n/i18n'
import type {
  ActivityStatus,
  ChatActivityItem,
  ChatSubagentItem,
  ChatCommentaryItem,
  ChatContextCompactionItem,
  ChatFileDiffItem,
  ChatMessageAttachment,
  ChatMessageItem,
  ChatThinkingItem,
  ChatToolItem,
  ThreadRunState,
  ToolStatus,
  TranscriptItem,
} from '../types'
import { TokenNumber } from '../activity'
import type { Tokens } from '../../cli-activity'
import { GroupReview } from '../collaboration/GroupReview'
import { AgentGroup, SubagentPanel, type AgentSelection } from './SubagentPanel'
import { AttachmentThumb } from './AttachmentThumb'
import { formatBytes, formatDuration } from './format'
import { GenerativeWidget } from './GenerativeWidget'
import { containsGenerativeWidget, parseGenerativeUiSegments } from './generative-ui'
import { workspaceMedia } from '../../workspace-media'
import { MediaText } from './MediaText'
import { renderMarkdownSegments } from './markdown'
import { librarySourceLine, onLibraryCitationClick } from './library-citation'
import { RichCodeBlock } from './RichCodeBlock'

type ProcessTranscriptItem = ChatToolItem | ChatThinkingItem | ChatActivityItem | ChatSubagentItem | ChatCommentaryItem

type TranscriptRenderEntry =
  | {
      kind: 'item'
      item: TranscriptItem
    }
  | {
      kind: 'assistant-turn'
      message: ChatMessageItem
      messageIndex: number
      processItems: ProcessTranscriptItem[]
    }
  | {
      kind: 'process-group'
      requestId: string
      startedAt?: number
      processItems: ProcessTranscriptItem[]
    }

/** Memoized transcript map / Memoized transcript list renderer */
export const Transcript = memo(function Transcript({
  items,
  sourceItems = items,
  readOnly = false,
  tokens,
  isRunning = false,
  activeRunState,
  onCopyMessage,
  onForkMessage,
  groupEnabled,
  onEditUserMessage,
  onUserMessageEditDismissed,
  onReviewFileChanges,
  onRewindFileChanges,
  rewindUsesBrokerLookup = false,
}: {
  items: TranscriptItem[]
  /** The broker history excludes recovered rows inserted solely for display. */
  sourceItems?: TranscriptItem[]
  readOnly?: boolean
  tokens?: Record<string, Tokens>
  isRunning?: boolean
  activeRunState?: ThreadRunState
  onCopyMessage?: (text: string) => void
  onForkMessage?: (messageId: string) => void
  groupEnabled?: boolean
  onEditUserMessage?: EditMessageHandler
  onUserMessageEditDismissed?: () => void
  onReviewFileChanges?: (item: ChatFileDiffItem) => void
  onRewindFileChanges?: (item: ChatFileDiffItem) => void
  rewindUsesBrokerLookup?: boolean
}) {
  const history = useRef(sourceItems)
  useLayoutEffect(() => { history.current = sourceItems }, [sourceItems])
  const entries = useMemo(() => groupTranscriptForRendering(items, activeRunState), [items, activeRunState])
  const ends = useMemo(() => groupEndMarkers(items), [items])
  const label = useLabels()
  const endNote = (id: string) => ends.has(id)
    ? <div className="group-end-note" data-testid="group-end-note" role="separator"
        aria-label={label('groupEnded')} data-mm-label={label('groupEnded')}>
        {label('groupEnded')}
      </div>
    : null
  const [selection, select] = useState<AgentSelection>()
  const groups = useMemo(() => {
    const result = new Map<string, ChatSubagentItem[]>()
    for (const item of items) {
      if (item.type !== 'subagent') continue
      const key = item.id.slice(0, item.id.lastIndexOf(':'))
      const list = result.get(key) ?? []
      list.push(item)
      result.set(key, list)
    }
    return result
  }, [items])
  const selected = selection && groups.get(selection.id.slice(0, selection.id.lastIndexOf(':')))
  const renderItem = (item: TranscriptItem): ReactNode => {
    if (item.type === 'subagent') {
      const agents = groups.get(item.id.slice(0, item.id.lastIndexOf(':'))) ?? [item]
      if (agents[0].id !== item.id) return null
      return <AgentGroup key={item.id} agents={agents} selectedId={selection?.id} select={select} />
    }
    if (item.type === 'commentary' && readOnly) {
      return <div key={item.id} className="timeline-note recent-plain">{item.content}</div>
    }
    if (item.type === 'commentary') return <AssistantMarkdown key={item.id}
      className="timeline-note markdown-body" content={item.content} />
    if (item.type === 'tool') return <ToolRow key={item.id} item={item} />
    if (item.type === 'thinking') return <ThinkingRow key={item.id} item={item} />
    if (item.type === 'activity') return <ActivityRow key={item.id} item={item} />
    if (item.type === 'context_compaction') return <ContextCompactionRow key={item.id} item={item} />
    if (item.type === 'file_diff') {
      return (
        <FileDiffRow
          key={item.id}
          item={item}
          onReviewFileChanges={onReviewFileChanges}
          onRewindFileChanges={onRewindFileChanges}
          rewindUsesBrokerLookup={rewindUsesBrokerLookup}
        />
      )
    }
    return (
      <ChatMessage
        key={item.id}
        item={item}
        history={history}
        showDurationLabel={false}
        readOnly={readOnly}
        usage={tokens?.[item.id]}
        canEdit={!readOnly && !isRunning}
        groupEnabled={groupEnabled}
        onCopyMessage={onCopyMessage}
        onForkMessage={onForkMessage}
        onEditUserMessage={onEditUserMessage}
        onUserMessageEditDismissed={onUserMessageEditDismissed}
      />
    )
  }

  return (
    <>
      {selection && selected && <SubagentPanel agents={selected} selection={selection} onSelect={select}
        renderStep={step=>selection.id.includes(':restored-') && step.type==='commentary'
          ? <div key={step.id} className="timeline-note recent-plain">{step.content}</div>
          : renderItem(step)} />}
      {entries.map((entry) => {
        if (entry.kind === 'item') return ends.has(entry.item.id)
          ? <Fragment key={entry.item.id}>{renderItem(entry.item)}{endNote(entry.item.id)}</Fragment>
          : renderItem(entry.item)
        if (entry.kind === 'process-group') {
          return (
            <Fragment key={`assistant-turn-assistant-${entry.requestId}`}>
            <ProcessTraceBlock
              liveStartedAt={entry.startedAt}
              processItems={entry.processItems}
              renderItem={renderItem}
              isRunning
            />
            </Fragment>
          )
        }
        const requestId = getAssistantRequestId(entry.message)
        const isActiveAssistantTurn = Boolean(activeRunState?.requestId && activeRunState.requestId === requestId)
        const liveStartedAt = isActiveAssistantTurn ? activeRunState?.startedAt : undefined
        const processDurationMs = entry.message.durationMs
        // 后续步骤到达时保留正文原位，下一段正文到达前也不把上一段挪到底部。
        const inline = Boolean(entry.message.content.trim()) && entry.processItems.slice(entry.messageIndex)
          .some(step => step.type !== 'activity' || step.status === 'error')
        const hasProcessTrace = entry.processItems.length > 0 || isActiveAssistantTurn
        return (
          <Fragment key={`assistant-turn-${entry.message.id}`}>
            {hasProcessTrace ? (
              <ProcessTraceBlock
                inlineMessage={inline ? entry.message : undefined}
                messageIndex={entry.messageIndex}
                status={entry.message.status}
                durationMs={processDurationMs}
                liveStartedAt={liveStartedAt}
                processItems={entry.processItems}
                renderItem={renderItem}
                isRunning={isActiveAssistantTurn}
              />
            ) : (
              entry.processItems.map((item) => renderItem(item))
            )}
            {!inline && <ChatMessage
              item={entry.message}
              history={history}
              readOnly={readOnly}
              usage={tokens?.[entry.message.id]}
              canEdit={!readOnly && !isRunning}
              showDurationLabel={!hasProcessTrace}
              onCopyMessage={onCopyMessage}
              onForkMessage={onForkMessage}
              onEditUserMessage={onEditUserMessage}
              onUserMessageEditDismissed={onUserMessageEditDismissed}
            />}
            {endNote(entry.message.id)}
          </Fragment>
        )
      })}
    </>
  )
})

function useLiveNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!active) {
      setNow(Date.now())
      return
    }
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active])

  return now
}

function groupTranscriptForRendering(items: TranscriptItem[], activeRunState?: ThreadRunState): TranscriptRenderEntry[] {
  const assistantRequestIds = new Set<string>()
  for (const item of items) {
    if (item.type === 'message' && item.role === 'assistant') {
      const requestId = getAssistantRequestId(item)
      if (requestId) assistantRequestIds.add(requestId)
    }
  }

  const messageOffsets = new Map<string, number>()
  const processItemsByRequestId = new Map<string, ProcessTranscriptItem[]>()
  for (const item of items) {
    if (item.type === 'message' && item.role === 'assistant') {
      const id = getAssistantRequestId(item)
      if (id) messageOffsets.set(id, processItemsByRequestId.get(id)?.length ?? 0)
    }
    if (!isProcessTranscriptItem(item)) continue
    const requestId = getProcessRequestId(item)
    if (!requestId || !assistantRequestIds.has(requestId)) continue
    const current = processItemsByRequestId.get(requestId) ?? []
    current.push(item)
    processItemsByRequestId.set(requestId, current)
  }

  const activeRequestId = activeRunState?.requestId
  const shouldGroupActiveRequest = Boolean(activeRequestId && !assistantRequestIds.has(activeRequestId))
  const activeProcessItems = shouldGroupActiveRequest
    ? items.filter((item): item is ProcessTranscriptItem => isProcessTranscriptItem(item) && getProcessRequestId(item) === activeRequestId)
    : []

  const entries: TranscriptRenderEntry[] = []
  let pendingProcessItems: ProcessTranscriptItem[] = []
  let lastAssistantEntry: Extract<TranscriptRenderEntry, { kind: 'assistant-turn' }> | null = null
  let didInsertActiveProcessGroup = false

  const flushProcessItems = () => {
    for (const item of pendingProcessItems) entries.push({ kind: 'item', item })
    pendingProcessItems = []
  }

  const insertActiveProcessGroup = () => {
    if (!shouldGroupActiveRequest || didInsertActiveProcessGroup || !activeRequestId) return
    flushProcessItems()
    entries.push({
      kind: 'process-group',
      requestId: activeRequestId,
      startedAt: activeRunState?.startedAt,
      processItems: uniqueProcessItems(activeProcessItems),
    })
    didInsertActiveProcessGroup = true
  }

  for (const item of items) {
    if (isProcessTranscriptItem(item)) {
      if (shouldGroupActiveRequest && getProcessRequestId(item) === activeRequestId) {
        insertActiveProcessGroup()
        continue
      }
      const requestId = getProcessRequestId(item)
      if (requestId && assistantRequestIds.has(requestId)) continue
      if (lastAssistantEntry) {
        lastAssistantEntry.processItems = uniqueProcessItems([...lastAssistantEntry.processItems, item])
        continue
      }
      pendingProcessItems.push(item)
      continue
    }

    if (item.type === 'message' && item.role === 'assistant') {
      const requestId = getAssistantRequestId(item)
      const requestProcessItems = requestId ? processItemsByRequestId.get(requestId) ?? [] : []
      const entry: Extract<TranscriptRenderEntry, { kind: 'assistant-turn' }> = {
        kind: 'assistant-turn',
        message: item,
        messageIndex: pendingProcessItems.length + (requestId ? messageOffsets.get(requestId) ?? 0 : 0),
        processItems: uniqueProcessItems([...pendingProcessItems, ...requestProcessItems]),
      }
      entries.push(entry)
      pendingProcessItems = []
      lastAssistantEntry = entry
      continue
    }

    flushProcessItems()
    entries.push({ kind: 'item', item })
    if (item.type === 'message' && item.role === 'user') lastAssistantEntry = null
  }

  insertActiveProcessGroup()
  flushProcessItems()
  return entries
}

function isProcessTranscriptItem(item: TranscriptItem): item is ProcessTranscriptItem {
  return item.type === 'tool' || item.type === 'thinking' || item.type === 'activity' || item.type === 'subagent' || item.type === 'commentary'
}

function getAssistantRequestId(item: ChatMessageItem): string | undefined {
  return item.id.startsWith('assistant-') ? item.id.slice('assistant-'.length) : undefined
}

function getProcessRequestId(item: ProcessTranscriptItem): string | undefined {
  if ('requestId' in item && item.requestId) return item.requestId
  // 独立窗口的投影不带内部 requestId，按新条目的展示 ID 恢复轮次。
  const turn = item.id.match(/^(?:agent|tool|thinking|note):([^:]+):/)
  if (turn) return turn[1]
  const id = item.type === 'activity' ? item.id : item.type === 'thinking' ? item.thinkingId : ''
  const match = id.match(/^(?:activity|thinking)-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-/i)
  return match?.[1]
}

function uniqueProcessItems(items: ProcessTranscriptItem[]): ProcessTranscriptItem[] {
  const seen = new Set<string>()
  const unique: ProcessTranscriptItem[] = []
  for (const item of items) {
    const key = getProcessItemKey(item)
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(item)
  }
  return unique
}

function getProcessItemKey(item: ProcessTranscriptItem): string {
  return `${item.type}:${item.id}`
}

/** ChatPage ResizeObserver listens for this to skip stick-to-bottom during local expand/collapse. */
const TRANSCRIPT_LAYOUT_TOGGLE_EVENT = 'chat-process-trace:toggle'

function getChatScrollRegion(node: EventTarget | null): HTMLElement | null {
  if (!node || !(node instanceof Element)) return null
  return node.closest('.chat-scroll-region') as HTMLElement | null
}

/** Keep scroll position stable when transcript blocks change height (details, process group, file diff). */
function handleTranscriptLayoutToggle(
  event: { currentTarget: EventTarget | null },
  applyToggle: () => void,
) {
  const scrollRegion = getChatScrollRegion(event.currentTarget)
  const scrollTop = scrollRegion?.scrollTop
  window.dispatchEvent(new CustomEvent(TRANSCRIPT_LAYOUT_TOGGLE_EVENT))
  applyToggle()
  if (!scrollRegion || scrollTop === undefined) return
  const restoreScroll = () => {
    const maxTop = Math.max(0, scrollRegion.scrollHeight - scrollRegion.clientHeight)
    scrollRegion.scrollTop = Math.min(scrollTop, maxTop)
  }
  window.requestAnimationFrame(() => {
    restoreScroll()
    window.requestAnimationFrame(restoreScroll)
  })
}

/**
 * 运行中的时长标签自己计时，避免整棵记录树每秒重渲染。
 * Only this leaf re-renders on the one-second tick; hoisting the clock to the
 * transcript root re-rendered every message and tool row once per second for
 * the whole run.
 */
const LiveProcessDuration = memo(function LiveProcessDuration({ startedAt }: { startedAt: number }) {
  const now = useLiveNow(true)
  // A ticking duration cannot identify a target. Keep its parent status and
  // controls observable so a real change still invalidates pending commands.
  return <span data-testid="chat-live-duration" data-mm-ignore="true">{formatDuration(Math.max(1, now - startedAt))}</span>
})

function responseLabelKey(status: ChatMessageItem['status']) {
  if (status === 'cancelled') return 'chat.responseCancelled'
  if (status === 'error') return 'chat.responseInterrupted'
  return 'chat.responseProcessed'
}

function ProcessTraceBlock({
  status = 'streaming',
  durationMs,
  liveStartedAt,
  processItems,
  inlineMessage,
  messageIndex = 0,
  renderItem,
  isRunning = false,
}: {
  status?: ChatMessageItem['status']
  durationMs?: number
  liveStartedAt?: number
  processItems: ProcessTranscriptItem[]
  inlineMessage?: ChatMessageItem
  messageIndex?: number
  renderItem: (item: TranscriptItem) => ReactNode
  isRunning?: boolean
}) {
  const { t } = useI18n()
  const [isOpen, setIsOpen] = useState(false)
  const [pinned, setPinned] = useState<ReadonlySet<string>>(new Set())
  const section = useRef<HTMLElement>(null)
  useEffect(() => {
    const node = section.current
    const trackExpanded = ({ target }: Event) => {
      if (!(target instanceof HTMLDetailsElement) || target.closest('.tool-batch')) return
      const id = target.dataset.transcriptItemId
      if (!id) return
      const expanded = target.open
      setPinned(current => {
        if (current.has(id) === expanded) return current
        const next = new Set(current)
        if (expanded) next.add(id)
        else next.delete(id)
        return next
      })
    }
    node?.addEventListener('toggle', trackExpanded, true)
    return () => node?.removeEventListener('toggle', trackExpanded, true)
  }, [])
  const traceLabel = t(isRunning ? 'chat.activeTrace' : status === 'error' || status === 'cancelled' ? 'chat.responseTrace' : 'chat.responseProcessed')
  const settledLabel = durationMs ? formatDuration(durationMs) : ''
  const hasAgents = processItems.some(item => item.type === 'subagent')
  const primary = processItems.filter(item => {
    if (item.type === 'activity') return item.status === 'error' || item.id.endsWith('-library')
    // 子任务已有独立入口；派发和等待的底层工具回执仍可在完整过程里核实。
    return !(hasAgents && item.type === 'tool' && item.status === 'done' && ['subagent', 'wait_agent'].includes(item.name))
  })
  // 只列出本轮相邻两次思考之间实际发生的调用，工具参数和结果仍由原工具行展示。
  const calls = new Map<string, string[]>()
  let thought: ChatThinkingItem | undefined
  for (const step of processItems) {
    if (step.type === 'thinking') thought = step
    if (step.type === 'tool' && thought && getProcessRequestId(step) === getProcessRequestId(thought)) {
      const names = calls.get(thought.id) ?? []
      names.push(toolLabel(step.name, t))
      calls.set(thought.id, names)
    }
  }
  const rows: (ProcessTranscriptItem | ChatMessageItem)[] = [...(isOpen ? processItems : primary)]
  if (inlineMessage) {
    const before = new Set(processItems.slice(0, messageIndex))
    const next = rows.findIndex(row => row.type !== 'message' && !before.has(row))
    rows.splice(next < 0 ? rows.length : next, 0, inlineMessage)
  }
  const groups: (ProcessTranscriptItem | ChatMessageItem)[][] = []
  for (const item of rows) {
    const group = groups[groups.length - 1]
    const first = group?.[0]
    if (item.type === 'tool' && item.status === 'done' && first?.type === 'tool' &&
        first.status === 'done' && first.name === item.name && !pinned.has(item.id) && !pinned.has(first.id)) group.push(item)
    else if (!isOpen && item.type === 'thinking' && first?.type === 'thinking' && item.status === 'done' &&
      first.status === 'done' && !item.content.trim() && !first.content.trim()) group.push(item)
    else groups.push([item])
  }
  // 正文与思考交错时保留完整时间线，避免最近六步预览截断前文。
  const interleaved = inlineMessage || primary.some(item => item.type === 'commentary' || item.type === 'thinking')
  const visible = isOpen || interleaved ? groups : groups.filter(([item], index) =>
    index >= groups.length - 6 || item.type === 'subagent' || pinned.has(item.id) ||
    ('status' in item && item.status !== 'done' && item.status !== 'info'))
  const canToggle = isOpen || primary.length < processItems.length || visible.length < groups.length ||
    groups.some(group => group.length > 1 && group[0].type === 'thinking')
  const traceOpen = useVoiceState(isOpen)
  useWorkspaceVoice(canToggle && processItems.map(item => item.id), {
    showProcess: () => {
      const node = section.current
      if (!node || Array.from(node.closest('.chat-transcript')?.querySelectorAll('.chat-process-group') ?? []).at(-1) !== node) return
      return voiceEdit(processItems[0]?.id, () => setIsOpen(true), () => traceOpen.current)
    },
  }, section)
  const toggle = t(isOpen ? 'chat.traceLess' : 'chat.traceMore')
  const header = <>
    <span>{traceLabel}</span>
    {settledLabel ? <span>{settledLabel}</span> : liveStartedAt !== undefined ? <LiveProcessDuration startedAt={liveStartedAt} /> : null}
    {primary.length > 0 && <span className="trace-count">{t(primary.length === 1 ? 'chat.singleStep' : 'chat.stepCount', { count: primary.length })}</span>}
  </>
  return (
    <section ref={section} className="chat-process-group">
      {canToggle ? <button type="button" className="chat-message__duration chat-message__duration--toggle chat-process-group__summary"
        title={toggle} aria-label={traceLabel + ' · ' + toggle} aria-expanded={isOpen}
        data-mm-label={toggle} data-mm-aliases={t('chat.responseDurationTitle')}
        onClick={event => handleTranscriptLayoutToggle(event, () => setIsOpen(value => !value))}>
        {header}<IconInline name="chevron" />
      </button> : <div className="chat-message__duration">{header}</div>}
      {visible.length > 0 && <div className="chat-process-group__body">{visible.map(group => {
        const first = group[0]
        if (first.type === 'thinking') {
          const durationMs = group.reduce((sum, item) => sum + (item.type === 'thinking' ? item.durationMs ?? 0 : 0), 0)
          return <ThinkingRow key={first.id} item={group.length === 1 ? first : { ...first, durationMs }} count={group.length} calls={calls.get(group[group.length - 1].id)?.join(' → ')} />
        }
        if (group.length < 2 || first.type !== 'tool') return renderItem(first)
        const label = t('chat.toolGroup', { name: toolLabel(first.name, t), count: group.length })
        return <details key={first.id} className="tool-batch" data-testid="transcript-tool-batch">
          <summary className="status-row__summary" data-mm-label={label}><span className="status-row__chevron" />{label}</summary>
          {group.map(renderItem)}
        </details>
      })}</div>}
    </section>
  )
}

const ChatMessage = memo(function ChatMessage({
  item,
  history,
  readOnly,
  usage,
  canEdit,
  showDurationLabel = true,
  onCopyMessage,
  onForkMessage,
  groupEnabled,
  onEditUserMessage,
  onUserMessageEditDismissed,
}: {
  item: ChatMessageItem
  history: { readonly current: readonly TranscriptItem[] }
  readOnly?: boolean
  usage?: Tokens
  canEdit: boolean
  showDurationLabel?: boolean
  onCopyMessage?: (text: string) => void
  onForkMessage?: (messageId: string) => void
  groupEnabled?: boolean
  onEditUserMessage?: EditMessageHandler
  onUserMessageEditDismissed?: () => void
}) {
  const { t, locale } = useI18n()
  const editCurrent = useRef<ReturnType<typeof guardEdit> | undefined>(undefined)
  const [isEditing, setIsEditing] = useState(false)
  const [savingEdit, setSavingEdit] = useState(false)
  const [editError, setEditError] = useState('')
  const [preserveEdit, setPreserveEdit] = useState(false)
  const [conflict, setConflict] = useState<string>()
  const editInFlight = useRef(false)
  const [draft, setDraft] = useState(item.content)
  const editTextareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (!isEditing) setDraft(item.content)
  }, [isEditing, item.content])

  useLayoutEffect(() => {
    if (!isEditing) return
    editTextareaRef.current?.focus({ preventScroll: true })
  }, [isEditing])

  const article = useRef<HTMLElement>(null)
  const beginEdit = () => {
    editCurrent.current = guardEdit(history.current, item.id)
    setPreserveEdit(false)
    setEditError('')
    setIsEditing(true)
  }
  useWorkspaceVoice(canEdit && !readOnly && !isEditing && item.role === 'user' && !!item.content.trim() && [item.id, item.content], {
    editMessage: ([n]) => {
      const users = history.current.filter(message => message.type === 'message' && message.role === 'user')
      if (item.id !== voiceOrdinal(users, n)?.id || article.current?.closest('.agent-pane')) return
      return voiceEdit(item.id, () => {
        beginEdit()
        article.current?.scrollIntoView({ block: 'nearest' })
      }, () => editTextareaRef.current?.value === item.content)
    },
  }, article)
  if (item.role === 'assistant' && !item.content.trim() && item.status === 'streaming') return null

  const attachments = item.attachments ?? []
  const hasBody =
    item.role === 'assistant' ? item.content.trim().length > 0 || attachments.length > 0 : item.content.trim().length > 0
  const durationLabel = showDurationLabel && item.role === 'assistant' && item.durationMs ? formatDuration(item.durationMs) : ''
  const showOutcome = item.role === 'assistant' && (item.status === 'cancelled' || item.status === 'error')
  const canCopy = item.content.trim().length > 0
  const canFork = hasBody && item.status !== 'streaming'
  const addressed = groupEnabled && isEditing && startsWithAddress(draft)
  const moveToDraft = preserveEdit || addressed || editRequiresDraft(item)
  const visibleContent = item.status === 'error' && item.content === 'Unable to submit the run.' ? t('chat.startFailed') : item.content
  const canSaveEdit = draft.trim().length > 0 && draft.trim() !== item.content.trim()
  const shouldRenderBubble = isEditing || hasBody

  const saveEdit = async (replaceDraft?: string) => {
    if (!canSaveEdit || editInFlight.current || !onEditUserMessage) return
    if (!moveToDraft && editCurrent.current && !editCurrent.current.matches(history.current)) {
      setPreserveEdit(true)
      setEditError(submissionNotice({code: 'invalid-argument', message: changedEditHint}, locale).message)
      editTextareaRef.current?.focus({ preventScroll: true })
      return
    }
    editInFlight.current = true
    setSavingEdit(true)
    setEditError('')
    try {
      const result = await onEditUserMessage(item.id, draft.trim(), {
        origin: editCurrent.current?.origin, toDraft: preserveEdit, replaceDraft,
      })
      if (result && typeof result === 'object' && result.conflictingDraft !== undefined) {
        setConflict(result.conflictingDraft)
        return
      }
      setConflict(undefined)
      if (result && typeof result === 'object') {
        if (result.preserveEdit) setPreserveEdit(true)
        setEditError(result.message)
      }
      if (result === false || (result && typeof result === 'object')) editTextareaRef.current?.focus({ preventScroll: true })
      else setIsEditing(false)
    } catch {
      setEditError(t('chat.startFailed'))
    } finally {
      editInFlight.current = false
      setSavingEdit(false)
    }
  }

  const contentNode = (
    <>
      {attachments.length > 0 ? <ChatAttachmentList attachments={attachments} /> : null}
      {isEditing ? (
        <div className="chat-message-edit">
          <textarea
            ref={editTextareaRef}
            readOnly={savingEdit}
            aria-busy={savingEdit}
            value={draft}
            aria-label={t('chat.editMessageAria')}
            data-mm-label={t('chat.editMessageAria')}
            data-mm-aliases={t('chat.editMessage')}
            data-mm-exposure="value"
            onChange={(event) => setDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (editInFlight.current || event.nativeEvent.isComposing) return
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                event.preventDefault()
                if (canSaveEdit) saveEdit()
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                onUserMessageEditDismissed?.()
                setIsEditing(false)
                setDraft(item.content)
              }
            }}
          />
          {!preserveEdit && <small>{t(item.group ? 'chat.groupEditNotice' : editRequiresDraft(item) ? 'chat.editDraftNotice' :
            addressed ? 'chat.addressEditNotice' : 'chat.editReplaceNotice')}</small>}
          {editError && <small role="alert">{editError}</small>}
          {conflict !== undefined && <GroupReview title={t('chat.groupEditConflictTitle')} busy={savingEdit}
            cancel={() => setConflict(undefined)}>
            <p>{t('chat.groupEditConflict')}</p>
            <div data-mm-sensitive="true" className="chat-draft-comparison">
              <p><strong>{t('chat.groupEditBefore')}</strong>{conflict}</p>
              <p><strong>{t('chat.groupEditAfter')}</strong>{draft}</p>
            </div>
            <footer>
              <button type="button" className="btn btn-ghost" data-testid="group-edit-keep" disabled={savingEdit}
                data-mm-label={t('chat.groupEditKeep')} onClick={() => setConflict(undefined)}>{t('chat.groupEditKeep')}</button>
              <button type="button" className="btn btn-primary" data-testid="group-edit-replace" disabled={savingEdit}
                data-mm-sensitive="true" data-mm-label={t('chat.groupEditReplace')}
                onClick={() => void saveEdit(conflict)}>{t('chat.groupEditReplace')}</button>
            </footer>
          </GroupReview>}
          <div className="chat-message-edit__actions">
            <button
              type="button"
              className="chat-message-edit__btn chat-message-edit__btn--cancel"
              disabled={savingEdit}
              data-mm-label={t('chat.editCancel')}
              data-mm-aliases={t('chat.editMessageAria')}
              onClick={() => {
                onUserMessageEditDismissed?.()
                setIsEditing(false)
              }}
            >
              <IconInline name="x" />
              <span>{t('chat.editCancel')}</span>
            </button>
            <button
              type="button"
              className="chat-message-edit__btn chat-message-edit__btn--submit"
              disabled={savingEdit || !canSaveEdit}
              data-mm-label={t(moveToDraft ? 'chat.editToDraft' : 'chat.editSubmit')}
              data-mm-aliases={t('chat.editMessageAria')}
              onClick={() => void saveEdit()}
            >
              <IconInline name="check" />
              <span>{t(moveToDraft ? 'chat.editToDraft' : 'chat.editSubmit')}</span>
            </button>
          </div>
        </div>
      ) : hasBody ? (
        item.role === 'assistant' ? (
          readOnly ? <div className="recent-plain">{visibleContent}</div> :
            <AssistantMessageContent content={visibleContent} status={item.status} />
        ) : (
          <div><p style={{whiteSpace:"pre-wrap"}}>{readOnly?item.content:<MediaText text={item.content}/>}</p></div>
        )
      ) : null}
    </>
  )

  return (
    <article ref={article} className={`chat-message chat-message--${item.role} chat-message--${item.status}`} data-transcript-item-id={item.id}>
      <div className="chat-message__stack">
        {item.group?.speaker&&<GroupSpeaker group={item.group}/>}
        {item.bot && !item.group && item.role === 'assistant' &&
          <span className="bot-speaker"><BotAvatar bot={item.bot} />{item.bot.name}</span>}
        {durationLabel || showOutcome ? (
          <span className="chat-message__duration" title={durationLabel ? t('chat.responseDurationTitle') : undefined}>
            <span>{t(responseLabelKey(item.status))}</span>
            {durationLabel && <span>{durationLabel}</span>}
          </span>
        ) : null}
        {shouldRenderBubble ? <div className="chat-message__bubble markdown-body">{contentNode}</div> : null}
        {usage && item.role === 'assistant' && <TokenNumber value={usage} />}
        {!isEditing && shouldRenderBubble ? (
          <div className="chat-message-actions" aria-label={t('chat.messageActionsAria')}>
            <button
              type="button"
              className="chat-message-action"
              disabled={!canCopy}
              title={t('chat.copyMessage')}
              aria-label={t('chat.copyMessage')}
              data-mm-label={t('chat.copyMessage')}
              data-mm-aliases={t('chat.messageActionsAria')}
              onClick={() => onCopyMessage?.(visibleContent)}
            >
              <IconInline name="copy" />
            </button>
            {!readOnly && item.bot && <BotRemember item={item} />}
            {!readOnly && item.role === 'assistant' && onForkMessage ? (
              <button
                type="button"
                className="chat-message-action"
                disabled={!canFork}
                title={t('chat.forkMessage')}
                aria-label={t('chat.forkMessage')}
                data-mm-label={t('chat.forkMessage')}
                data-mm-aliases={t('chat.messageActionsAria')}
                onClick={() => onForkMessage?.(item.id)}
              >
                <IconInline name="fork" />
              </button>
            ) : null}
            {!readOnly && item.role === 'user' ? (
              <button
                type="button"
                className="chat-message-action"
                disabled={!canEdit}
                title={t('chat.editMessage')}
                aria-label={t('chat.editMessage')}
                data-mm-label={t('chat.editMessage')}
                data-mm-aliases={t('chat.messageActionsAria')}
                onClick={beginEdit}
              >
                <IconInline name="edit" />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </article>
  )
})

const AssistantMessageContent = memo(function AssistantMessageContent({
  content,
  status,
}: {
  content: string
  status: ChatMessageItem['status']
}) {
  const isStreaming = status === 'streaming'
  const segments = useMemo(
    () => (containsGenerativeWidget(content) ? parseGenerativeUiSegments(content, isStreaming) : []),
    [content, isStreaming],
  )

  const bots = useBots()
  const { locale } = useI18n()
  if (bots && content.trimStart().startsWith('```bot-draft')) {
    if (isStreaming) return <span role="status">{locale === 'zh' ? '正在起草 Bot…' : 'Drafting bot…'}</span>
    const draft = status === 'done' && parseDraft(content)
    if (draft && !('question' in draft)) return <BotDraftCard draft={draft}
      action={locale === 'zh' ? '在添加页打开' : 'Review and add'}
      apply={()=>bots.open({initialTab:'new', initialDraft:draft})}/>
  }
  if (segments.length === 0) {
    return (
      <>
        <AssistantMarkdown content={content || (isStreaming ? '' : ' ')} />
        {isStreaming ? <span className="typing-dot" /> : null}
      </>
    )
  }

  return (
    <>
      {segments.map((segment, index) => {
        if (segment.type === 'text') {
          return (
            <AssistantMarkdown key={`text-${index}`} className="assistant-text-segment" content={segment.content} />
          )
        }
        return <GenerativeWidget key={`widget-${index}`} widget={segment} />
      })}
      {isStreaming ? <span className="typing-dot" /> : null}
    </>
  )
})

const AssistantMarkdown = memo(function AssistantMarkdown({
  content,
  className,
}: {
  content: string
  className?: string
}) {
  const { t } = useI18n()
  const segments = useMemo(() => renderMarkdownSegments(content), [content])
  const body = segments.map((segment, index) => {
    if (segment.type === 'code') {
      return <RichCodeBlock key={`code-${index}`} code={segment.code} language={segment.language} />
    }
    return (
      <div
        key={`html-${index}`}
        className="assistant-markdown__html"
        data-mm-label={segment.html.includes('#agentos-library/') ? t('chat.libraryCitation') : undefined}
        data-mm-sensitive="true"
        onClick={onLibraryCitationClick}
        dangerouslySetInnerHTML={{ __html: segment.html }}
      />
    )
  })

  if (className) return <div className={className}>{body}</div>
  return <>{body}</>
})

const ToolRow = memo(function ToolRow({ item }: { item: ChatToolItem }) {
  const { t } = useI18n()
  const statusLabel: Record<ToolStatus, string> = {
    denied: t('chat.toolDenied'), done: t('chat.toolDone'), error: t('chat.toolError'),
    running: t('chat.toolRunning'), cancelled: t('chat.stepCancelled'),
  }
  const failed = item.status === 'denied' || item.status === 'error'
  const hasDetails = Boolean(item.inputPreview?.trim() || item.output?.trim() || item.detail?.trim())
  const inlineDetail = failed ? item.output || item.detail : summarizeInlineToolInput(item) ?? item.detail
  const [isOpen, setIsOpen] = useState(false)
  const detail = useRef<HTMLDetailsElement>(null)
  useWorkspaceVoice(failed && hasDetails && /^(?:bash|terminal|shell|command|exec_command|powershell|cmd)$/i.test(item.name) && [item.id, item.status], {
    failedCommand: () => {
      const node = detail.current
      if (!node || node.closest('.agent-pane') || Array.from(node.closest('.chat-transcript')?.querySelectorAll('details.tool-row--error,details.tool-row--denied') ?? []).at(-1) !== node) return
      return voiceEdit(item.id, () => { setIsOpen(true); node.scrollIntoView({ block: 'nearest' }) }, () => node.open && !!node.querySelector('.status-row__body'))
    },
  }, detail)
  const label = toolLabel(item.name, t)
  const summary = <>
    <span className={`status-row__chevron${hasDetails ? '' : ' status-row__chevron--hidden'}`} />
    <span className="tool-row__name" title={item.name}>{label}</span>
    {inlineDetail && <span className="tool-row__detail" title={inlineDetail.slice(0, 512)}>{inlineDetail}</span>}
    <span className="tool-row__status">{statusLabel[item.status]}</span>
    {!!item.durationMs && item.durationMs >= 1000 && <time>{formatDuration(item.durationMs)}</time>}
  </>
  const testId = item.name.startsWith('mcp__') ? 'transcript-mcp-tool-call' : 'transcript-tool-call'
  if (!hasDetails) return <div className={`tool-row tool-row--${item.status} tool-row--static`} data-transcript-item-id={item.id}>
    <div className="status-row__summary status-row__summary--static" data-testid={testId}>{summary}</div>
  </div>
  const output = item.output || (failed ? item.detail : undefined)
  const show = (value: string) => value.replace(/\n… \[truncated\]$/, '\n… ' + t('chat.stepTruncated'))
  return <details ref={detail} className={`tool-row tool-row--${item.status}`} data-transcript-item-id={item.id}
    data-testid={testId} data-mm-label={label} data-mm-aliases={statusLabel[item.status]}
    open={isOpen} onToggle={event => handleTranscriptLayoutToggle(event, () => setIsOpen(event.currentTarget.open))}>
    <summary className="status-row__summary" data-mm-label={label} data-mm-aliases={statusLabel[item.status]}>{summary}</summary>
    {isOpen && <div className="status-row__body">
      {item.inputPreview && <><span>{t('chat.stepInput')}</span><code>{show(item.inputPreview)}</code></>}
      {output && <><span>{t(failed ? 'chat.stepError' : 'chat.stepOutput')}</span><code data-testid="tool-output">{show(output)}</code></>}
      {item.detail && item.detail !== output && <small>{item.detail}</small>}
    </div>}
  </details>
})

const TOOL_LABELS: Record<string, string> = {
  read: 'toolRead', read_file: 'toolRead', bash: 'toolRun', run_command: 'toolRun', shell: 'toolRun',
  glob: 'toolFind', grep: 'toolSearch', grep_search: 'toolSearch', edit: 'toolEdit', replace_file_content: 'toolEdit',
}
function toolLabel(name: string, t: (key: string) => string) {
  const key = TOOL_LABELS[name.toLowerCase()]
  return typeof key === 'string' ? t(`chat.${key}`) : formatToolDisplayName(name)
}

function formatToolDisplayName(toolName: string): string {
  const match = /^mcp__(.+?)__(.+)$/.exec(toolName)
  if (!match) return toolName
  return `${match[1]} · ${match[2]}`
}

function summarizeInlineToolInput(item: ChatToolItem): string | undefined {
  const kind = TOOL_LABELS[item.name.toLowerCase()]
  const input = parseToolInputPreview(item.inputPreview)
  if (!input) return item.inputPreview.trim().slice(0, 240) || undefined

  if (kind === 'toolRun') {
    return pickString(input.command ?? input.CommandLine) || pickString(input.description) || item.inputPreview.trim() || undefined
  }
  if (kind === 'toolRead' || kind === 'toolEdit') {
    return joinInlineParts([
      pickString(input.file_path ?? input.Path ?? input.path ?? input.TargetFile).split(/[\\/]/).pop() ?? '',
      formatInlineNumber('offset', input.offset),
      formatInlineNumber('limit', input.limit),
    ])
  }
  if (item.name === 'Glob') {
    return joinInlineParts([pickString(input.pattern), pickString(input.path)])
  }
  if (item.name === 'Grep') {
    return joinInlineParts([pickString(input.pattern), pickString(input.path), pickString(input.include)])
  }
  if (item.name === 'LS') {
    return pickString(input.path) || item.inputPreview.trim() || undefined
  }
  return undefined
}

function parseToolInputPreview(value: string): Record<string, unknown> | undefined {
  const trimmed = value.trim()
  if (!trimmed) return undefined
  try {
    const parsed: unknown = JSON.parse(trimmed)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

function pickString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function formatInlineNumber(label: string, value: unknown): string {
  return typeof value === 'number' && Number.isFinite(value) ? `${label} ${value}` : ''
}

function joinInlineParts(parts: string[]): string | undefined {
  const text = parts.filter(Boolean).join(' · ')
  return text || undefined
}

const ThinkingRow = memo(function ThinkingRow({ item, count = 1, calls }: { item: ChatThinkingItem; count?: number; calls?: string }) {
  const { t } = useI18n()
  const [isOpen, setIsOpen] = useState(false)
  const running = item.status === 'running'
  const hasText = Boolean(item.content.trim())
  const title = count > 1 ? t('chat.thoughtCount', { count }) : t(running ? 'chat.thinkingRunning' : item.status === 'cancelled' ? 'chat.stepCancelled'
    : item.status === 'error' ? 'chat.responseInterrupted' : item.summary && hasText ? 'chat.thoughtSummary' : 'chat.thoughtFinished')
  const summary = <>
    <span className="status-row__chevron" />
    <span className="thinking-row__title">{title}</span>
    {running && item.startedAt ? <LiveProcessDuration startedAt={item.startedAt} /> : null}
    {!!item.durationMs && <time>{formatDuration(item.durationMs)}</time>}
    {!running && !hasText && !isOpen && <span className="thinking-row__status">{t('chat.thoughtHidden')}</span>}
  </>
  return <details className={`thinking-row thinking-row--${item.status}`} data-transcript-item-id={item.id}
    data-count={count} data-testid="transcript-thinking" data-mm-label={title} open={isOpen}
    onToggle={event => handleTranscriptLayoutToggle(event, () => setIsOpen(event.currentTarget.open))}>
    <summary className="thinking-row__header" data-mm-label={title}>{summary}</summary>
    {isOpen && <>
      {hasText ? <pre>{item.content}</pre> : <div className="thinking-row__note">
        {t(running ? 'chat.thoughtPending' : 'chat.thoughtHidden')}
      </div>}
      {calls && <div className="thinking-row__note">{t('chat.followingTools', { calls })}</div>}
    </>}
  </details>
})

const ActivityRow = memo(function ActivityRow({ item }: { item: ChatActivityItem }) {
  const { t } = useI18n()
  const statusLabel: Record<ActivityStatus, string> = {
    done: t('chat.activityDone'),
    error: t('chat.activityError'),
    info: t('chat.activityInfo'),
    running: t('chat.activityRunning'),
  }
  const hasDetails = Boolean(item.preview?.trim())
  const [isOpen, setIsOpen] = useState(item.status === 'running')

  useEffect(() => {
    setIsOpen(item.status === 'running')
  }, [item.status])

  const summary = (
    <>
      <span className={`status-row__chevron${hasDetails ? '' : ' status-row__chevron--hidden'}`} aria-hidden="true" />
      <span className="activity-row__dot" />
      <span className="activity-row__title">{item.title}</span>
      <span className="activity-row__status">{statusLabel[item.status]}</span>
      {item.detail ? <span className="activity-row__detail">{item.detail}</span> : null}
    </>
  )

  if (!hasDetails) {
    return (
      <div className={`activity-row activity-row--${item.status} activity-row--static`} data-transcript-item-id={item.id}>
        <div className="activity-row__main activity-row__main--static">{summary}</div>
      </div>
    )
  }

  return (
    <details
      className={`activity-row activity-row--${item.status}`}
      data-transcript-item-id={item.id}
      data-mm-label={item.title}
      data-mm-aliases={statusLabel[item.status]}
      open={isOpen}
      onToggle={(event) => handleTranscriptLayoutToggle(event, () => setIsOpen(event.currentTarget.open))}
    >
      <summary className="activity-row__main" data-mm-label={item.title} data-mm-aliases={statusLabel[item.status]}>{summary}</summary>
      {item.preview && item.id.endsWith('-library') ? (
        <pre className="library-activity-sources">{item.preview.split('\n').map((line, i) => {
          const source = librarySourceLine(line)
          if (!source || !window.desktop?.library) return <span key={i}>{source?.title ?? line}</span>
          return <a key={i} data-mm-label={source.title} data-mm-sensitive="true" href={source.href}
            onClick={onLibraryCitationClick}>{source.title}</a>
        })}</pre>
      ) : item.preview ? <pre>{item.preview}</pre> : null}
    </details>
  )
})

const ContextCompactionRow = memo(function ContextCompactionRow({ item }: { item: ChatContextCompactionItem }) {
  const { locale, t } = useI18n()
  const hasDetails = Boolean(item.summary?.trim() || item.error?.trim())
  const [isOpen, setIsOpen] = useState(false)
  const title =
    item.status === 'running'
      ? t('chat.contextCompactionRunning')
      : item.status === 'error'
        ? t('chat.contextCompactionFailed')
        : t('chat.contextCompactionDone')
  const triggerLabel = contextCompactionTriggerLabel(item.trigger, t)
  const meta = [
    triggerLabel,
    formatContextCompactionTokens(item, locale, t),
    item.durationMs ? formatDuration(item.durationMs) : '',
    item.preservedMessageCount ? t('chat.contextCompactionPreserved', { count: item.preservedMessageCount }) : '',
  ].filter(Boolean)
  const summary = (
    <>
      <span className="context-compaction-row__line" aria-hidden="true" />
      <span className="context-compaction-row__pill">
        <IconInline name={item.status === 'error' ? 'x' : item.status === 'running' ? 'refresh' : 'check'} />
        <span className="context-compaction-row__title">{title}</span>
        {meta.length > 0 ? <span className="context-compaction-row__meta">{meta.join(' · ')}</span> : null}
        <span className={`status-row__chevron${hasDetails ? '' : ' status-row__chevron--hidden'}`} aria-hidden="true" />
      </span>
      <span className="context-compaction-row__line" aria-hidden="true" />
    </>
  )

  const record = useRef<HTMLDetailsElement>(null)
  useWorkspaceVoice(hasDetails && !!item.summary && [item.id, item.status], {
    summary: () => {
      const node = record.current
      if (!node || Array.from(node.closest('.chat-transcript')?.querySelectorAll('details.context-compaction-row') ?? []).at(-1) !== node) return
      return voiceEdit(item.id, () => { setIsOpen(true); node.scrollIntoView({ block: 'nearest' }) }, () => node.open && !!node.querySelector('pre'))
    },
  }, record)
  if (!hasDetails) {
    return (
      <div className={`context-compaction-row context-compaction-row--${item.status}`} data-transcript-item-id={item.id}>
        <div className="context-compaction-row__summary context-compaction-row__summary--static">{summary}</div>
      </div>
    )
  }

  return (
    <details ref={record}
      className={`context-compaction-row context-compaction-row--${item.status}`}
      data-transcript-item-id={item.id}
      data-mm-label={title}
      data-mm-aliases={meta.join('|')}
      open={isOpen}
      onToggle={(event) => handleTranscriptLayoutToggle(event, () => setIsOpen(event.currentTarget.open))}
    >
      <summary className="context-compaction-row__summary" data-mm-label={title}>{summary}</summary>
      <div className="context-compaction-row__body">
        {item.error ? <p>{item.error}</p> : null}
        {item.summary ? (
          <>
            <span>{t('chat.contextCompactionSummaryTitle')}</span>
            <pre>{item.summary}</pre>
          </>
        ) : null}
      </div>
    </details>
  )
})

function contextCompactionTriggerLabel(
  trigger: ChatContextCompactionItem['trigger'],
  t: (path: string, vars?: Record<string, string | number>) => string,
): string {
  if (trigger === 'manual') return t('chat.contextCompactionManual')
  if (trigger === 'auto') return t('chat.contextCompactionAuto')
  return ''
}

function formatContextCompactionTokens(
  item: ChatContextCompactionItem,
  locale: string,
  t: (path: string, vars?: Record<string, string | number>) => string,
): string {
  if (typeof item.preTokens !== 'number') return ''
  const formatter = new Intl.NumberFormat(locale)
  const pre = formatter.format(item.preTokens)
  if (typeof item.postTokens !== 'number') return t('chat.contextCompactionPreTokens', { pre })
  return t('chat.contextCompactionTokens', { pre, post: formatter.format(item.postTokens) })
}

const FileDiffRow = memo(function FileDiffRow({
  item,
  onReviewFileChanges,
  onRewindFileChanges,
  rewindUsesBrokerLookup,
}: {
  item: ChatFileDiffItem
  onReviewFileChanges?: (item: ChatFileDiffItem) => void
  onRewindFileChanges?: (item: ChatFileDiffItem) => void
  rewindUsesBrokerLookup: boolean
}) {
  const { t } = useI18n()
  const [isOpen, setIsOpen] = useState(item.status === 'captured')
  const additions = item.files.reduce((sum, file) => sum + file.additions, 0)
  const deletions = item.files.reduce((sum, file) => sum + file.deletions, 0)
  const diffSupportsRewind =
    item.rewindable !== false && (!item.backendId || item.backendId === 'claude-code')
  const canRewind = Boolean(
    item.status !== 'reverted' && diffSupportsRewind && (rewindUsesBrokerLookup || item.checkpointId),
  )
  const canReview = item.status !== 'reviewed' && item.status !== 'reverted'
  const section = useRef<HTMLElement>(null)
  const currentDiff = () => {
    const el = section.current
    if (!el || el.closest('.agent-pane')) return
    const rows = Array.from(el.closest('.chat-transcript')?.querySelectorAll('.file-diff-row') ?? []).filter(voiceVisible)
    if (rows.at(-1) === el) return el
  }
  useWorkspaceVoice([item.id, item.changeSetId, item.status, item.files.map(file => [file.path, file.additions, file.deletions])], {
    showChanges: () => {
      const root = currentDiff()
      if (root) return voiceEdit(item.id, () => setIsOpen(true), () => !!root.querySelector('.file-diff-row__body'))
    },
    showDiff: ([name]) => {
      const root = currentDiff()
      const file = one(item.files, f => fileNamed(f.relativePath || f.path, name))
      if (!root || !file) return
      return voicePlan([item.changeSetId, file.path], async ({ wait }) => {
        setIsOpen(true)
        const index = item.files.indexOf(file)
        if (!await wait(() => root.querySelectorAll('details.file-diff-file')[index])) return false
        const node = root.querySelectorAll<HTMLDetailsElement>('details.file-diff-file')[index]
        if (!node || node.querySelector('summary')?.dataset.mmLabel !== (file.relativePath || file.path)) return false
        node.open = true
        node.scrollIntoView({ block: 'nearest' })
        return node.open
      })
    },
    markReviewed: () => {
      const root = currentDiff()
      if (root && canReview && onReviewFileChanges && isOpen) return voiceEdit([item.threadId, item.changeSetId, item.files],
        () => onReviewFileChanges(item), () => root.classList.contains('file-diff-row--reviewed'),
        item.files.map(file => file.relativePath || file.path).join(' · '))
    },
  }, section)

  useEffect(() => {
    if (item.status === 'captured') setIsOpen(true)
  }, [item.status])

  return (
    <section ref={section} className={`file-diff-row file-diff-row--${item.status}`} data-transcript-item-id={item.id} aria-label={t('chat.fileDiffAria')}>
      <div className="file-diff-row__header">
        <span className="file-diff-row__icon" aria-hidden="true">
          <IconInline name="files" />
        </span>
        <div className="file-diff-row__copy">
          <strong>{t('chat.fileDiffTitle', { count: item.files.length })}</strong>
          <button
            type="button"
            className="file-diff-row__link"
            data-mm-label={isOpen ? t('chat.fileDiffHide') : t('chat.fileDiffView')}
            data-mm-aliases={t('chat.fileDiffAria')}
            onClick={(event) => handleTranscriptLayoutToggle(event, () => setIsOpen((value) => !value))}
          >
            {isOpen ? t('chat.fileDiffHide') : t('chat.fileDiffView')}
          </button>
          {!diffSupportsRewind && <span className="file-diff-row__detail">{t('chat.backendNoRewind')}</span>}
          {item.detail ? <span className="file-diff-row__detail">{item.detail}</span> : null}
        </div>
        <div className="file-diff-row__stats" aria-label={t('chat.fileDiffStats')}>
          <span className="file-diff-row__stat file-diff-row__stat--add">+{additions}</span>
          <span className="file-diff-row__stat file-diff-row__stat--delete">-{deletions}</span>
        </div>
        <div className="file-diff-row__actions">
          <button
            type="button"
            className="btn btn-ghost btn-compact"
            disabled={!canRewind}
            title={canRewind ? t('chat.fileDiffRevert') : t('chat.fileDiffUnavailable')}
            data-mm-label={item.status === 'reverted' ? t('chat.fileDiffReverted') : t('chat.fileDiffRevert')}
            data-mm-aliases={t('chat.fileDiffAria')}
            onClick={() => onRewindFileChanges?.(item)}
          >
            <IconInline name="undo" />
            <span>{item.status === 'reverted' ? t('chat.fileDiffReverted') : t('chat.fileDiffRevert')}</span>
          </button>
          <button
            type="button"
            className="btn btn-primary btn-compact"
            disabled={!canReview}
            data-mm-label={item.status === 'reviewed' ? t('chat.fileDiffReviewed') : t('chat.fileDiffReview')}
            data-mm-aliases={t('chat.fileDiffAria')}
            onClick={() => onReviewFileChanges?.(item)}
          >
            <IconInline name="check" />
            <span>{item.status === 'reviewed' ? t('chat.fileDiffReviewed') : t('chat.fileDiffReview')}</span>
          </button>
        </div>
      </div>
      {isOpen ? (
        <div className="file-diff-row__body">
          {item.files.length > 0 ? (
            item.files.map((file, index) => (
              <details className="file-diff-file" key={`${file.path}-${index}`} open={index === 0}>
                <summary
                  className="file-diff-file__summary"
                  data-mm-label={file.relativePath || file.path}
                  data-mm-aliases={t('chat.fileDiffAria')}
                >
                  <span>{file.relativePath || file.path}</span>
                  <span className="file-diff-file__stats">
                    <span className="file-diff-row__stat file-diff-row__stat--add">+{file.additions}</span>
                    <span className="file-diff-row__stat file-diff-row__stat--delete">-{file.deletions}</span>
                  </span>
                </summary>
                {file.hunks.length > 0 ? (
                  <div className="file-diff-file__hunks">
                    {file.hunks.map((hunk, hunkIndex) => (
                      <div className="file-diff-hunk" key={`${file.path}-hunk-${hunkIndex}`}>
                        <div className="file-diff-hunk__meta">
                          @@ -{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@
                        </div>
                        {hunk.lines.map((line, lineIndex) => (
                          <div className={`file-diff-line file-diff-line--${line.kind}`} key={`${hunkIndex}-${lineIndex}`}>
                            <span className="file-diff-line__number">{line.oldLineNumber ?? ''}</span>
                            <span className="file-diff-line__number">{line.newLineNumber ?? ''}</span>
                            <code>
                              {line.kind === 'add' ? '+' : line.kind === 'delete' ? '-' : ' '}
                              {line.content}
                            </code>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="file-diff-file__empty">{t('chat.fileDiffEmpty')}</p>
                )}
                {file.truncated && <p className="file-diff-file__empty">{t('chat.stepTruncated')}</p>}
              </details>
            ))
          ) : (
            <p className="file-diff-file__empty">{t('chat.fileDiffEmpty')}</p>
          )}
        </div>
      ) : null}
    </section>
  )
})

function ChatAttachmentList({ attachments }: { attachments: ChatMessageAttachment[] }) {
  return (
    <div className="chat-message-attachments">
      {attachments.map((attachment) => (
        <div key={attachment.id} data-workspace-path={attachment.path || undefined} className={`chat-message-attachment chat-message-attachment--${attachment.kind}`}>
          <AttachmentThumb attachment={attachment} />
          <span className="chat-message-attachment__copy">
            <span>{workspaceMedia(attachment.path) ? <a href="#" data-media={attachment.path} data-mm-label={attachment.name}>{attachment.name}</a> : attachment.name}</span>
            <span>{attachment.preview || formatBytes(attachment.size)}</span>
          </span>
        </div>
      ))}
    </div>
  )
}
