/**
 * 活跃会话视图：滚动区域 + Transcript + 底部 Composer 槽。
 * Active conversation layout wiring transcript viewport and composer slot.
 */

import type { EditMessageHandler } from '../../chat-recovery'
import { TokenNumber } from '../activity'
import type { ThreadActivity } from '../../cli-activity'
import { memo, useState, useEffect, useMemo, type ReactNode, type RefObject } from 'react'
import { IconInline } from '../../icon-inline'
import { useI18n } from '../../i18n/i18n'
import type { ChatFileDiffItem, ThreadRunState } from '../types'
import { Transcript } from './Transcript'
import { useThreadChatState } from './thread-chat-state-store'

type ChatThreadViewProps = {
  /** 会话内容直接从 `ThreadChatStateStore` 订阅，流式 delta 不再穿过 `ChatPage`。 */
  threadId: string | undefined
  isRunning: boolean
  activeRunState?: ThreadRunState
  composer: ReactNode
  recovery?: ReactNode
  scrollRegionRef: RefObject<HTMLDivElement | null>
  showScrollButton: boolean
  onScrollToBottom: (behavior: ScrollBehavior) => void
  onCopyMessage: (text: string) => void
  onForkMessage?: (messageId: string) => void
  groupEnabled: boolean
  onEditUserMessage: EditMessageHandler
  onUserMessageEditDismissed?: () => void
  onReviewFileChanges: (item: ChatFileDiffItem) => void
  onRewindFileChanges: (item: ChatFileDiffItem) => void
  rewindUsesBrokerLookup?: boolean
}

/** 有消息时的会话区：可滚动 Transcript + 吸底按钮 + Composer 插槽 / Active thread: scrollable transcript, scroll-to-bottom control, composer slot */
export function ChatThreadView({
  threadId,
  isRunning,
  activeRunState,
  composer,
  recovery,
  scrollRegionRef,
  showScrollButton,
  onScrollToBottom,
  onCopyMessage,
  onForkMessage,
  groupEnabled,
  onEditUserMessage,
  onUserMessageEditDismissed,
  onReviewFileChanges,
  onRewindFileChanges,
  rewindUsesBrokerLookup,
}: ChatThreadViewProps) {
  const { t } = useI18n()

  return (
    <>
      {/* 主滚动区：ChatPage 据此计算吸底与 ResizeObserver / Main scroll viewport; ChatPage attaches stick-to-bottom logic here */}
      <div className="chat-scroll-region" id="chat-scroll-region" ref={scrollRegionRef}>
        <div className="chat-transcript" id="chat-transcript" aria-live="polite">
          <ThreadTranscript
            threadId={threadId}
            isRunning={isRunning}
            activeRunState={activeRunState}
            onCopyMessage={onCopyMessage}
            onForkMessage={onForkMessage}
            groupEnabled={groupEnabled}
            onEditUserMessage={onEditUserMessage}
            onUserMessageEditDismissed={onUserMessageEditDismissed}
            onReviewFileChanges={onReviewFileChanges}
            onRewindFileChanges={onRewindFileChanges}
            rewindUsesBrokerLookup={rewindUsesBrokerLookup}
          />
          {recovery}
        </div>
      </div>
      {/* 远离底部时的快捷回底（可见性由 `showScrollButton` 控制）/ Floating control when user scrolled up */}
      <button
        type="button"
        className="btn btn-scroll-bottom"
        id="btn-scroll-bottom"
        title={t('chat.scrollBottomTitle')}
        aria-label={t('chat.scrollBottomAria')}
        aria-hidden={!showScrollButton}
        tabIndex={showScrollButton ? 0 : -1}
        data-visible={showScrollButton || undefined}
        data-mm-label={t('chat.scrollBottomAria')}
        onClick={() => onScrollToBottom('smooth')}
      >
        <IconInline name="arrowDown" />
      </button>
      {/* Composer 由父级 `ChatPage` 传入，保持布局插槽稳定 / Composer is slotted from `ChatPage` for stable layout */}
      {composer}
    </>
  )
}

/**
 * 唯一订阅 transcript 的组件。放在 `ChatPage` 之下，
 * 一次流式回答期间只有它（和 `Transcript`）重渲染。
 */
const ThreadTranscript = memo(function ThreadTranscript({
  threadId,
  ...rest
}: { threadId: string | undefined } & Omit<Parameters<typeof Transcript>[0], 'items' | 'sourceItems'>) {
  const chatState = useThreadChatState(threadId)
  const { t } = useI18n()
  const [usage, setUsage] = useState<{ id: string; value: ThreadActivity }>()
  const running = rest.isRunning
  const session = chatState.sessionId
  useEffect(() => {
    const read = window.desktop?.getThreadTokens
    if (!threadId || !read || running) return
    let disposed = false
    const refresh = () => {
      read(threadId)
        .then((value) => {
          if (!disposed) setUsage({ id: threadId, value })
        })
        .catch(() => {
          /* 统计不可用时仍可正常阅读和发送 */
        })
    }
    refresh()
    const unsubscribe = window.desktop?.onActivityChanged?.(refresh)
    return () => {
      disposed = true
      unsubscribe?.()
    }
  }, [threadId, session, running])
  const summary = usage?.id === threadId ? usage?.value : undefined
  const items = useMemo(() => {
    const agents = summary?.agents
    if (!agents) return chatState.items
    const present = new Set(
      chatState.items.flatMap((i) => (i.type === 'subagent' ? [i.requestId || i.id.split(':')[1]] : [])),
    )
    return chatState.items.flatMap((item) => {
      const recovered = item.type === 'message' && item.role === 'assistant' && agents[item.id]
      return recovered && recovered[0]?.requestId && !present.has(recovered[0].requestId)
        ? [...recovered, item]
        : [item]
    })
  }, [chatState.items, summary?.agents])
  return (
    <>
      {summary?.total && (
        <div className="chat-token-total">
          {t('activity.total')} <TokenNumber value={summary.total} />
        </div>
      )}
      <Transcript key={threadId} items={items} sourceItems={chatState.items} {...rest} tokens={summary?.messages} />
    </>
  )
})
