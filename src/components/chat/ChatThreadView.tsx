/**
 * 活跃会话视图：滚动区域 + Transcript + 底部 Composer 槽。
 * Active conversation layout wiring transcript viewport and composer slot.
 */

import { memo, type ReactNode, type RefObject } from 'react'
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
  scrollRegionRef: RefObject<HTMLDivElement | null>
  showScrollButton: boolean
  onScrollToBottom: (behavior: ScrollBehavior) => void
  onCopyMessage: (text: string) => void
  onForkMessage: (messageId: string) => void
  onEditUserMessage: (messageId: string, text: string) => void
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
  scrollRegionRef,
  showScrollButton,
  onScrollToBottom,
  onCopyMessage,
  onForkMessage,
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
            onEditUserMessage={onEditUserMessage}
            onUserMessageEditDismissed={onUserMessageEditDismissed}
            onReviewFileChanges={onReviewFileChanges}
            onRewindFileChanges={onRewindFileChanges}
            rewindUsesBrokerLookup={rewindUsesBrokerLookup}
          />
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
}: { threadId: string | undefined } & Omit<Parameters<typeof Transcript>[0], 'items'>) {
  const chatState = useThreadChatState(threadId)
  return <Transcript key={threadId} items={chatState.items} {...rest} />
})
