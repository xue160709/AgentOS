import { one, sameName, useVoiceState, useWorkspaceVoice, voiceEdit, voiceNumber, voiceShown } from '../multimodal/workspace-voice'
import { dayStart } from '../cli-activity'
import { Fragment, memo, useMemo, useCallback, useEffect, useState } from 'react'
import type { ActivityPeriod, NativeChat, RecentChat, RecentQuery, ToolId } from '../cli-activity'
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

export const RecentChats = memo(function RecentChats({ current, threads, onOpen, formatTime }: Props) {
  const { t, locale } = useI18n()
  const timestamp = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'medium' }), [locale])
  const [arrange, setArrange] = useState(false)
  const [group, setGroup] = useState<NonNullable<RecentQuery['group']>>('none')
  const [sort, setSort] = useState<NonNullable<RecentQuery['sort']>>('newest')
  const initial = group === 'none' ? 8 : 3
  const [collapsed, collapse] = useState(false)
  const [filters, showFilters] = useState(false)
  const [search, setSearch] = useState('')
  const [tool, setTool] = useState<ToolId>()
  const [period, setPeriod] = useState<ActivityPeriod>('all')
  const [limit, show] = useState(8)
  const navigation = useMemo(() => ({ tool, period, limit, group, sort }), [tool, period, limit, group, sort])
  const load = useCallback(
    (refresh: boolean) => {
      // 同步线程切换、归档和重命名。流式消息正文不经侧栏传输。
      if (!window.desktop?.listRecentChats)
        return Promise.resolve({ rows: [], more: false, loading: false, unavailable: [] })
      return window.desktop.listRecentChats({ search, ...navigation, refresh })
    },
    [search, navigation, threads],
  )
  const { data, error, refresh } = useActivity(load, !collapsed, search ? undefined : navigation)
  const visible = useVoiceState({ current, data, group, sort, period, tool, error })
  const matchesTool = (id: ToolId, name: string) => sameName(id, name) || sameName(backendDisplayName(id), name)
  useWorkspaceVoice(window.desktop?.listRecentChats && [current, navigation, collapsed, search,
    data?.rows.map(row => [row.key, row.title, row.updatedAt])], {
    recentGroup: () => voiceEdit(group, () => { collapse(false); setArrange(true); setGroup('time'); show(3) },
      () => visible.current.group === 'time' && (!data?.rows.length || voiceShown('.recent-group'))),
    recentSort: ([order]) => {
      const next = order === '最早' ? 'oldest' : 'newest'
      return voiceEdit(next, () => { collapse(false); setArrange(true); setSort(next); show(initial) },
        () => visible.current.sort === next && (sort === next || visible.current.data !== data) && !visible.current.error)
    },
    recentFilter: ([n, name]) => {
      const id = one(CLI_AGENT_BACKEND_IDS, id => matchesTool(id, name))
      const days = voiceNumber(n)
      const range = days === 1 ? 'today' : days === 7 ? 'week' : days === 30 ? 'month' : undefined
      if (!id || !range) return
      return voiceEdit([id, range], () => {
        collapse(false)
        showFilters(true)
        setTool(id)
        setPeriod(range)
        show(initial)
      }, () => visible.current.tool === id && visible.current.period === range && !visible.current.error &&
        ((id === tool && range === period) || visible.current.data !== data))
    },
    recentRefresh: () => !data?.loading && voiceEdit(navigation, () => { collapse(false); refresh() },
      () => visible.current.data !== data && !visible.current.error),
    recentOpen: ([day, name, title]) => {
      if (!data || data.loading || collapsed) return
      const date = new Date()
      date.setDate(date.getDate() - (day === '昨天' ? 1 : day === '前天' ? 2 : 0))
      const item = one(data.rows, row => !row.threadId && !!row.tool && matchesTool(row.tool, name) &&
        sameName(row.title, title) && (!day || dayStart(row.updatedAt) === dayStart(date.getTime())))
      if (item) return voiceEdit(item.key, () => onOpen(item), () => visible.current.current === item.key &&
        voiceShown('.recent-reader .recent-readonly'))
    },
  }, '.recent-chats')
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
              show(initial)
            }
          }}
        >
          <IconInline name="search" />
        </button>
        <button type="button" className="app-sidebar-section-action recent-arrange"
          aria-label={t('activity.arrange')} title={t('activity.arrange')} data-mm-label={t('activity.arrange')}
          aria-expanded={arrange && !collapsed} data-active={group !== 'none' || sort !== 'newest'}
          onClick={() => { setArrange(!arrange || collapsed); collapse(false) }}>
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
            <path d="M4 13V3m-3 3 3-3 3 3m5-3v10m-3-3 3 3 3-3" />
          </svg>
        </button>
        <RefreshActivity refresh={() => { collapse(false); refresh() }} busy={data?.loading} />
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
                  show(initial)
                }}
              />
              <select
                aria-label={t('activity.tools')}
                data-mm-label={t('activity.tools')}
                value={tool || ''}
                onChange={(e) => {
                  setTool((e.target.value as ToolId) || undefined)
                  show(initial)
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
                  show(initial)
                }}
              />
            </div>
          )}
          {arrange && (
            <div className="recent-filters recent-options">
              <label>{t('activity.group')}
                <select value={group} data-mm-label={t('activity.group')} onChange={e => {
                  setGroup(e.target.value as typeof group)
                  show(e.target.value === 'none' ? 8 : 3)
                }}>
                  {['none', 'time', 'cli'].map(id => <option key={id} value={id}>{t(`activity.groupBy.${id}`)}</option>)}
                </select>
              </label>
              <label>{t('activity.sort')}
                <select value={sort} data-mm-label={t('activity.sort')} onChange={e => {
                  setSort(e.target.value as typeof sort)
                  show(initial)
                }}>
                  {['newest', 'oldest', 'cliAsc', 'cliDesc'].map(id => <option key={id} value={id}>{t(`activity.order.${id}`)}</option>)}
                </select>
              </label>
            </div>
          )}
          {data?.rows.map((item, index) => {
            const source = item.tool ? backendDisplayName(item.tool) : 'AgentOS'
            const startsGroup = item.group && item.group !== data.rows[index - 1]?.group
            const heading = item.group === item.tool || item.group === 'AgentOS' ? source : t(`activity.${item.group}`)
            const title = item.title || t('activity.untitled')
            const info = [source, item.project]
              .filter(Boolean)
              .join(' · ')
            return (
              <Fragment key={item.key}>
                {startsGroup && <h3 className="recent-group">{heading}</h3>}
                <button
                  type="button"
                  className="recent-row"
                  data-testid="recent-chat"
                  data-mm-label={title}
                  aria-current={current === item.key ? 'page' : undefined}
                  title={[title, info, item.model, timestamp.format(item.updatedAt)].filter(Boolean).join('\n')}
                  onClick={() => onOpen(item)}
                >
                  <span>{title}</span>
                  <time>{formatTime(item.updatedAt)}</time>
                  <small data-cli={item.tool}>{info}</small>
                </button>
              </Fragment>
            )
          })}
          {error ? <small role="alert">{t('activity.error')}</small> : <SourceNote state={data} />}
          {data && !data.rows.length && !data.loading && !error && <small>{t('activity.empty')}</small>}
          {data?.more && (
            <button
              type="button"
              className="app-sidebar-expand-section"
              data-mm-label={t('activity.more')}
              onClick={() => show((n) => Math.min(100000, n + (group === 'none' ? 30 : 10)))}
            >
              {t('activity.more')}
            </button>
          )}
          {limit > initial && (
            <button
              type="button"
              className="app-sidebar-expand-section"
              data-mm-label={t('activity.less')}
              onClick={() => show(initial)}
            >
              {t('activity.less')}
            </button>
          )}
        </>
      )}
    </section>
  )
})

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
