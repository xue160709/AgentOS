import { useCallback, useEffect, useState } from 'react'
import type { ActivityPeriod, NativeChat, RecentChat, ToolId } from '../cli-activity'
import { CLI_AGENT_BACKEND_IDS } from '../claude-chat-types'
import { useI18n } from '../i18n/i18n'
import { backendDisplayName } from '../model-pick'
import { IconInline } from '../icon-inline'
import { PeriodSelect, RefreshActivity, SourceNote, TokenNumber, useActivity } from './activity'
import { Transcript } from './chat/Transcript'
import type { ThreadMetadata } from './types'

type Props = {
  current?: string
  threads: ThreadMetadata[]
  onOpen: (item: RecentChat) => void
  formatTime: (time: number) => string
}

export function RecentChats({ current, threads, onOpen, formatTime }: Props) {
  const { t } = useI18n()
  const [collapsed, collapse] = useState(false)
  const [filters, showFilters] = useState(false)
  const [search, setSearch] = useState('')
  const [tool, setTool] = useState<ToolId>()
  const [period, setPeriod] = useState<ActivityPeriod>('all')
  const [limit, show] = useState(8)
  const load = useCallback(
    (refresh: boolean) => {
      // 同步线程切换、归档和重命名。流式消息正文不经侧栏传输。
      if (!window.desktop?.listRecentChats)
        return Promise.resolve({ rows: [], more: false, loading: false, unavailable: [] })
      return window.desktop.listRecentChats({ search, tool, period, limit, refresh })
    },
    [search, tool, period, limit, threads],
  )
  const { data, error, refresh } = useActivity(load)
  if (!window.desktop?.listRecentChats) return null
  const name = t('activity.recent')
  return (
    <section className="recent-chats no-drag" data-testid="recent-chats" aria-label={name}>
      <div className="app-sidebar-section-heading">
        <button
          type="button"
          className="app-sidebar-section-label recent-title"
          aria-expanded={!collapsed}
          data-mm-label={name}
          onClick={() => collapse((v) => !v)}
        >
          {name}
          <IconInline name="chevron" />
        </button>
        <button
          type="button"
          className="app-sidebar-section-action"
          aria-label={t('activity.find')}
          title={t('activity.find')}
          data-mm-label={t('activity.find')}
          aria-expanded={filters && !collapsed}
          onClick={() => {
            collapse(false)
            showFilters(!filters || collapsed)
            if (filters && !collapsed) {
              setSearch('')
              setTool(undefined)
              setPeriod('all')
              show(8)
            }
          }}
        >
          <IconInline name="search" />
        </button>
        <RefreshActivity refresh={refresh} busy={data?.loading} />
      </div>
      {!collapsed && (
        <>
          {filters && (
            <div className="recent-filters">
              <input
                type="search"
                autoFocus
                maxLength={160}
                value={search}
                placeholder={t('activity.search')}
                aria-label={t('activity.search')}
                data-mm-label={t('activity.search')}
                onChange={(e) => {
                  setSearch(e.target.value)
                  show(8)
                }}
              />
              <select
                aria-label={t('activity.tools')}
                data-mm-label={t('activity.tools')}
                value={tool || ''}
                onChange={(e) => {
                  setTool((e.target.value as ToolId) || undefined)
                  show(8)
                }}
              >
                <option value="">{t('activity.tools')}</option>
                {CLI_AGENT_BACKEND_IDS.map((id) => (
                  <option key={id} value={id}>
                    {backendDisplayName(id)}
                  </option>
                ))}
              </select>
              <PeriodSelect
                period={period}
                change={(v) => {
                  setPeriod(v)
                  show(8)
                }}
              />
            </div>
          )}
          {data?.rows.map((item) => {
            const title = item.title || t('activity.untitled')
            const info = [item.tool ? backendDisplayName(item.tool) : 'AgentOS', item.project]
              .filter(Boolean)
              .join(' · ')
            return (
              <button
                type="button"
                className="recent-row"
                key={item.key}
                data-testid="recent-chat"
                data-mm-label={title}
                aria-current={current === item.key ? 'page' : undefined}
                title={[title, info, item.model, new Date(item.updatedAt).toLocaleString()].filter(Boolean).join('\n')}
                onClick={() => onOpen(item)}
              >
                <span>{title}</span>
                <time>{formatTime(item.updatedAt)}</time>
                <small>{info}</small>
              </button>
            )
          })}
          {error ? <small role="alert">{t('activity.error')}</small> : <SourceNote state={data} />}
          {data && !data.rows.length && !data.loading && !error && <small>{t('activity.empty')}</small>}
          {data?.more && (
            <button
              type="button"
              className="app-sidebar-expand-section"
              data-mm-label={t('activity.more')}
              onClick={() => show((n) => Math.min(100000, n + 30))}
            >
              {t('activity.more')}
            </button>
          )}
          {limit > 8 && (
            <button
              type="button"
              className="app-sidebar-expand-section"
              data-mm-label={t('activity.less')}
              onClick={() => show(8)}
            >
              {t('activity.less')}
            </button>
          )}
        </>
      )}
    </section>
  )
}

export function RecentReader({ row, onClose }: { row: RecentChat; onClose?: () => void }) {
  const { t, locale } = useI18n()
  const [chat, setChat] = useState<NativeChat | null>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !document.querySelector('.recent-reader .agent-pane, [aria-modal="true"]') &&
        !(event.target instanceof HTMLInputElement)
      )
        onClose?.()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [onClose])
  useEffect(() => {
    let ignore = false
    setChat(undefined)
    window.desktop?.readRecentChat?.(row.key).then(
      (value) => {
        if (!ignore) setChat(value)
      },
      () => {
        if (!ignore) setChat(null)
      },
    )
    return () => {
      ignore = true
    }
  }, [row.key, attempt])
  return (
    <section className="chat-page has-messages recent-reader" data-testid="recent-reader" aria-label={row.title}>
      <div className="chat-scroll-region">
        <div className="chat-transcript">
          <div className="recent-meta">
            <span>
              {[backendDisplayName(row.tool), row.model, row.project, new Date(row.updatedAt).toLocaleString(locale)]
                .filter(Boolean)
                .join(' · ')}
            </span>
            {chat?.total && <TokenNumber value={chat.total} />}
          </div>
          {chat === undefined ? (
            <p role="status">{t('activity.loading')}</p>
          ) : !chat ? (
            <p role="alert">
              {t('activity.missing')}{' '}
              <button
                type="button"
                className="btn btn-ghost"
                data-mm-label={t('activity.retry')}
                onClick={() => retry((n) => n + 1)}
              >
                {t('activity.retry')}
              </button>
            </p>
          ) : (
            <>
              <Transcript
                items={chat.items}
                readOnly
                tokens={chat.messages}
                onCopyMessage={(text) => void navigator.clipboard.writeText(text).catch(() => {})}
              />
              {chat.incomplete && <small>{t('activity.partialChat')}</small>}
            </>
          )}
        </div>
      </div>
      <div className="recent-readonly">{t('activity.readOnly')}</div>
    </section>
  )
}
