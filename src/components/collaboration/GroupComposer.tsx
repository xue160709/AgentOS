import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import type { ChatModelPick as Pick, CliAgentBackendSettings } from '../../claude-chat-types'
import type { CollaborationCommand } from '../../collaboration'
import { isCompactCommand } from '../../chat-preflight'
import { declinedInvitation, groupIntent, redirectsDiscussion } from '../../group-intent'
import { currentGuests, lastGroup, identity, speakerName, type GroupActivity } from '../../group-chat'
import { familyLink } from '../../thread-family'
import { modelPickFromRow, modelPickKey, sameModelTarget, type ModelPickMenuRow } from '../../model-pick'
import { agyVariant } from '../../reasoning-effort'
import type { ThreadMetadata } from '../types'
import { useThreadChatSelector } from '../chat/thread-chat-state-store'
import { useLabels } from './labels'
import { ModelSelect } from './models'
import './group.css'

export type GroupHandle = {
  send: (text: string, files: boolean) => Promise<'normal' | 'sent' | 'blocked'>
  open: (mode: 'invite' | 'branch') => void
  branch: (created?: () => void) => Promise<boolean>
  stop: () => Promise<boolean>
}
type Props = {
  thread?: ThreadMetadata
  threads: ThreadMetadata[]
  text: string
  host?: Pick
  rows: ModelPickMenuRow[]
  settings?: CliAgentBackendSettings
  create: () => Promise<string | undefined>
  navigate: (id: string) => void
  messageThread?: (target: ThreadMetadata) => void
  focus: () => void
  locked: boolean
}
const memoryKey = 'agentos.group.model-aliases.v1'
function preferences(): Record<string, string> {
  try {
    const data = JSON.parse(localStorage.getItem(memoryKey) ?? '{}')
    return data && typeof data === 'object' ? data : {}
  } catch {
    return {}
  }
}

function rosterOf(picks: Pick[], host?: Pick) {
  return [...new Map(picks.filter((p) => !sameModelTarget(p, host)).map((p) => [modelPickKey(p), p])).values()]
}
function useProgress(id?: string) {
  const [progress, set] = useState<GroupActivity>()
  const [ready, mark] = useState(false)
  useEffect(() => {
    if (!id) return
    let alive = true,
      latest = -1
    const refresh = async () => {
      const result = await window.desktop
        ?.collaborate?.({ kind: 'groupStatus', threadId: id })
        .catch(() => undefined)
      if (alive && result?.ok && result.value.revision >= latest) {
        latest = result.value.revision
        set(result.value.group)
        mark(true)
      }
    }
    const off = window.desktop?.onCollaborationChanged?.((notice) => {
      if (notice.groupThreadId === id) void refresh()
    })
    void refresh()
    return () => {
      alive = false
      off?.()
    }
  }, [id])
  return { progress, ready }
}

export const GroupComposer = forwardRef<GroupHandle, Props>(function GroupComposer(
  { thread, threads, text, host, rows, settings, create, navigate, messageThread, focus, locked },
  ref,
) {
  const label = useLabels()
  const id = thread?.id
  const { progress, ready } = useProgress(id)
  const history = useThreadChatSelector(
    id,
    (state) => {
      const group = lastGroup(state.items)
      if (!group) return
      let total = 0
      for (let i = state.items.length - 1; i >= 0; i--) {
        const item = state.items[i]
        if (item.type !== 'message' || !item.group) continue
        if (item.group.round !== group.round) break
        total += item.group.tokens ?? 0
        if (item.group.kind === 'request') break
      }
      return { group, total: group.usage?.tokens ?? total }
    },
    (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b),
  )
  const last = history?.group
  const roster = currentGuests(last, host)
  const [mode, setMode] = useState<'invite' | 'branch'>()
  const [choice, choose] = useState<Pick>()
  const [title, rename] = useState('')
  const [manual, setManual] = useState<Pick[]>()
  const [budget, setBudget] = useState(120000)
  const [rounds, setRounds] = useState(1)
  const [problem, fail] = useState('')
  const [prefs, setPrefs] = useState(preferences)
  const hostKey = host && modelPickKey(host)
  useEffect(() => {
    setManual(undefined)
    setMode(undefined)
    fail('')
  }, [hostKey])
  useEffect(() => {
    fail('')
  }, [text])
  const alive = useRef(true)
  const busy = useRef(false)
  const [pending, setPending] = useState(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const link = familyLink(thread?.creationSource)
  const parent = threads.find(
    (t) =>
      !t.archivedAt &&
      !t.purpose &&
      t.id !== id &&
      (link.parentThreadId
        ? t.id === link.parentThreadId && t.projectId === thread?.projectId
        : t.id === link.originThreadId),
  )
  const catalog = useMemo(() => rows.map(modelPickFromRow), [rows])
  // ACP 将同一模型的不同强度列成多个 ID。自然语言按系列取默认档，显式选择仍保留每个档位。
  const candidates = useMemo(() => {
    const preferred = settings?.backends.antigravity?.defaultModel
    const unique = new Map<string, Pick>()
    for (const p of catalog) {
      const key =
        p.backendId === 'antigravity' ? p.providerId + '|' + agyVariant(p.anthropicModel).family : modelPickKey(p)
      if (!unique.has(key) || p.anthropicModel === preferred) unique.set(key, p)
    }
    return [...unique.values()]
  }, [catalog, settings])
  const parse = (body: string) => {
    if (isCompactCommand(body)) return
    const typed = groupIntent(body, candidates, roster, host, prefs)
    if (!typed && progress && roster.length && redirectsDiscussion(body))
      return { targets: roster, unresolved: [] }
    return typed
  }
  const intent = parse(text)
  const selected = isCompactCommand(text) ? [] : manual ?? intent?.targets ?? []
  const unresolved = manual ? [] : (intent?.unresolved ?? [])
  const visible = rosterOf([...roster, ...selected], host)
  const resolve = (name: string, p: Pick) => {
    const aliases = { ...prefs, [name]: modelPickKey(p) }
    setPrefs(aliases)
    try {
      localStorage.setItem(memoryKey, JSON.stringify(aliases))
    } catch {
      /* 偏好不可写时仅本页有效 */
    }
    fail('')
  }
  const run = async (command: CollaborationCommand) => {
    if (busy.current) return
    busy.current = true
    setPending(true)
    fail('')
    try {
      const result = await window.desktop?.collaborate?.(command)
      if (!result?.ok) {
        if (alive.current) fail(label(result?.error ?? 'error'))
        return
      }
      return result.value
    } catch {
      if (alive.current) fail(label('error'))
      return
    } finally {
      busy.current = false
      if (alive.current) setPending(false)
    }
  }
  const open = (next: 'branch' | 'invite', p?: Pick) => {
    setMode(next)
    fail('')
    choose(p ?? (next === 'branch' ? host : undefined))
    rename(p ? speakerName(p) + ' · ' + (thread?.title ?? '') : '')
  }
  const branch = async (p = host, name = '', brief?: string, created?: () => void) => {
    if (!id || !p) {
      fail(label('unavailableOwner'))
      return false
    }
    const result = await run({
      kind: 'branch',
      id: crypto.randomUUID(),
      threadId: id,
      pick: p,
      title: (name.trim() || label('branch')).slice(0, 100),
      ...(brief ? { brief } : {}),
    })
    if (result?.createdThread && alive.current) {
      created?.()
      navigate(result.createdThread)
      return true
    }
    return false
  }
  const exclude = async (p: Pick) => {
    if (!last || !id) return
    const result = await run({ kind: 'excludeGuest', threadId: id, round: last.round, pick: p })
    if (result && alive.current) {
      const next = manual?.filter((q) => !sameModelTarget(p, q))
      setManual(next?.length ? next : undefined)
    }
  }
  const stop = async () =>
    !id || !progress || !!(await run({ kind: 'stopGroup', threadId: id, round: progress.round }))
  const leave = async () => {
    if (id && last && !(await run({ kind: 'leaveGroup', threadId: id, round: last.round }))) return false
    setManual(undefined)
    setMode(undefined)
    focus()
    return true
  }
  useImperativeHandle(ref, () => ({
    open,
    branch: (created) => branch(host, '', undefined, created),
    stop,
    async send(body, files) {
      const request = parse(body)
      if (manual?.length === 0 || isCompactCommand(body)) {
        if (progress && !(await stop())) return 'blocked'
        setManual(undefined)
        setMode(undefined)
        return 'normal'
      }
      if (request?.leave && !files) return (await leave()) ? 'sent' : 'blocked'
      if (manual?.length && declinedInvitation(body)) {
        fail(label('invitationConflict'))
        return 'blocked'
      }
      // 运行中也不能把普通输入、否定或回顾当作向所有嘉宾授权发言。
      if (!manual && !request) {
        if (progress && !(await stop())) return 'blocked'
        return 'normal'
      }
      if (files) {
        fail(label('groupTextOnly'))
        return 'blocked'
      }
      if (!body.trim() || body.trim().length > 6000) {
        fail(label('groupLength'))
        return 'blocked'
      }
      if (!host) {
        fail(label('unavailableOwner'))
        return 'blocked'
      }
      if (!manual && request?.unresolved.length) {
        fail(label('chooseGuest'))
        return 'blocked'
      }
      const targets = manual ?? request?.targets ?? []
      if (request?.branch && !manual && targets.length === 1) {
        return (await branch(targets[0], body, body)) ? 'sent' : 'blocked'
      }
      const members = rosterOf([...roster, ...targets], host)
      if (!targets.length || members.length > 3) {
        fail(label('groupLimit'))
        return 'blocked'
      }
      const threadId = id ?? (await create())
      if (!threadId || !alive.current) return 'blocked'
      const result = await run({
        kind: 'group',
        threadId,
        id: crypto.randomUUID(),
        text: body,
        host,
        members,
        targets,
        budget,
        revisions: rounds,
      })
      if (!result) return 'blocked'
      if (alive.current) {
        setManual(undefined)
        setMode(undefined)
        if (!id) navigate(threadId)
        else focus()
      }
      return 'sent'
    },
  }))
  if (!mode && !last && !progress && !problem && !intent && !manual && !link.parentThreadId && !parent) return null
  const blocked = locked || pending
  const message =
    last?.outcome && last.outcome !== 'done'
      ? label(last.outcome)
      : last && !last.outcome && !progress && ready
        ? label('groupInterrupted')
        : ''
  const showGroup = !!(last || progress || intent || manual || mode === 'invite')
  return (
    <div className="group-composer" data-testid="group-composer">
      {(parent || link.parentThreadId) && (
        <div className="group-line group-parent">
          {parent ? (
            <button
              type="button"
              data-mm-label={label(link.parentThreadId ? 'parent' : 'origin')}
              data-testid="group-parent"
              title={parent.title}
              onClick={() => navigate(parent.id)}
            >
              ↖ {label(link.parentThreadId ? 'parent' : 'origin')} · {parent.title}
            </button>
          ) : (
            <span>{label('parentGone')}</span>
          )}
          {parent && messageThread && (
            <button
              type="button"
              data-mm-label={label('sendParent')}
              data-testid="group-message-parent"
              onClick={() => messageThread(parent)}
            >
              {label('sendParent')}
            </button>
          )}
          {id && link.parentThreadId && (
            <button
              type="button"
              data-mm-label={label('detach')}
              data-testid="group-detach"
              disabled={pending}
              onClick={() => void run({ kind: 'detach', threadId: id })}
            >
              {label('detach')}
            </button>
          )}
        </div>
      )}
      {showGroup && (
        <div className="group-line">
          <span title={host && identity(host)}>
            {label('host')} · <strong>{host ? speakerName(host) : '—'}</strong>
          </span>
          {visible.map((p) => (
            <button
              type="button"
              key={modelPickKey(p)}
              className="group-guest"
              data-mm-label={identity(p)}
              title={identity(p)}
              disabled={blocked}
              aria-pressed={selected.some((x) => sameModelTarget(x, p))}
              onClick={() => {
                const next = selected.some((x) => sameModelTarget(x, p))
                  ? selected.filter((x) => !sameModelTarget(x, p))
                  : [...selected, p]
                setManual(next.length || intent ? next : undefined)
                fail('')
                focus()
              }}
            >
              {speakerName(p)}
            </button>
          ))}
          {!progress && (selected.length > 0 || unresolved.length > 0 || manual?.length === 0) && (
            <button
              type="button"
              data-mm-label={label('hostOnly')}
              data-testid="group-host-only"
              disabled={blocked}
              aria-pressed={manual?.length === 0}
              onClick={() => {
                setManual(manual?.length === 0 ? undefined : [])
                fail('')
                focus()
              }}
            >
              {label('hostOnly')}
            </button>
          )}
          {!progress && visible.length > 0 && (
            <button
              type="button"
              data-mm-label={label('askGroup')}
              disabled={blocked}
              onClick={() => {
                setManual(visible)
                focus()
              }}
            >
              {label('askGroup')}
            </button>
          )}
          {!progress && (
            <button
              type="button"
              data-mm-label={label('groupDetails')}
              data-testid="group-manage"
              disabled={blocked}
              onClick={() => (mode === 'invite' ? setMode(undefined) : open('invite'))}
            >
              {label('groupDetails')}
            </button>
          )}
          {progress ? (
            <button
              className="group-stop"
              type="button"
              data-mm-label={label('stopGroup')}
              data-testid="group-stop"
              disabled={pending}
              onClick={() => void stop()}
            >
              {label('stopGroup')}
            </button>
          ) : (
            <button
              type="button"
              data-mm-label={label('leaveGroup')}
              data-testid="group-leave"
              disabled={blocked}
              onClick={() => void leave()}
            >
              {label('leaveGroup')}
            </button>
          )}
        </div>
      )}
      {unresolved.map(({ name, choices }) => (
        <div className="group-line" key={name}>
          <span>
            {name} · {label(choices.length ? 'chooseGuest' : 'missingGuest')}
          </span>
          {!!choices.length && (
            <select
              data-mm-label={label('resolveGuest')}
              aria-label={label('resolveGuest')}
              value=""
              data-testid="group-resolve"
              onChange={(e) => {
                const p = catalog.find((q) => modelPickKey(q) === e.target.value)
                if (p) resolve(name, p)
              }}
            >
              <option value="" disabled>
                {label('select')}
              </option>
              {choices.map((p) => (
                <option key={modelPickKey(p)} value={modelPickKey(p)}>
                  {identity(p)}
                </option>
              ))}
            </select>
          )}
        </div>
      ))}
      {mode && (
        <div className="group-options" data-testid="group-options">
          <strong>{label(mode === 'invite' ? 'groupChat' : 'branch')}</strong>
          {mode === 'branch' && (
            <input
              data-mm-label={label('branchName')}
              aria-label={label('branchName')}
              placeholder={label('branchName')}
              data-testid="group-branch-title"
              maxLength={100}
              value={title}
              onChange={(e) => rename(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  if (!blocked) void branch(choice, title)
                }
              }}
            />
          )}
          <ModelSelect
            catalog={{
              rows: mode === 'branch' ? rows : rows.filter((r) => !sameModelTarget(modelPickFromRow(r), host)),
              settings,
            }}
            value={choice}
            change={choose}
            disabled={blocked}
          />
          {mode === 'invite' && (
            <>
              <div className="group-line">
                <label>
                  {label('budgetLabel')}{' '}
                  <select
                    data-mm-label={label('budgetLabel')}
                    value={budget}
                    onChange={(e) => setBudget(Number(e.target.value))}
                  >
                    {[50000, 120000, 250000].map((n) => (
                      <option key={n} value={n}>
                        {n.toLocaleString()}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {label('rounds')}{' '}
                  <select
                    data-mm-label={label('rounds')}
                    value={rounds}
                    onChange={(e) => setRounds(Number(e.target.value))}
                  >
                    {[0, 1, 2].map((n) => (
                      <option key={n}>{n}</option>
                    ))}
                  </select>
                </label>
              </div>
              {id &&
                roster.map((p) => (
                  <div key={modelPickKey(p)} className="group-line">
                    <span title={identity(p)}>{identity(p)}</span>
                    <button
                      type="button"
                      data-mm-label={label('removeGuest')}
                      data-testid="group-remove"
                      disabled={blocked || !!progress}
                      onClick={() => void exclude(p)}
                    >
                      {label('removeGuest')}
                    </button>
                    <button
                      type="button"
                      data-mm-label={label('branchFrom')}
                      data-testid="guest-branch"
                      onClick={() => open('branch', p)}
                    >
                      {label('branchFrom')}
                    </button>
                  </div>
                ))}
            </>
          )}
          <div className="group-line">
            <button
              type="button"
              className="group-primary"
              data-mm-label={label(mode === 'invite' ? 'addGuest' : 'create')}
              data-testid="group-confirm"
              disabled={blocked || !choice}
              onClick={() => {
                if (mode === 'branch') {
                  void branch(choice, title)
                  return
                }
                if (!choice) return
                if (visible.length >= 3 && !visible.some((p) => sameModelTarget(p, choice))) {
                  fail(label('groupLimit'))
                  return
                }
                setManual(rosterOf([...selected, choice], host))
                choose(undefined)
                setMode(undefined)
                fail('')
                focus()
              }}
            >
              {label(mode === 'invite' ? 'addGuest' : 'create')}
            </button>
            <button
              type="button"
              data-mm-label={label('cancel')}
              onClick={() => {
                setMode(undefined)
                fail('')
                focus()
              }}
            >
              {label('cancel')}
            </button>
            <span>{label(mode === 'branch' ? 'branchNote' : 'cap')}</span>
          </div>
        </div>
      )}
      {showGroup && (
        <div className="group-status" role="status">
          {progress ? (
            <>
              {label('pendingGuest')} · {progress.pending.map(speakerName).join(' / ') || '…'} · {progress.calls}{' '}
              {label('calls')} · {progress.spent.toLocaleString()} / {progress.budget.toLocaleString()} Token
            </>
          ) : (
            <>
              {manual?.length === 0 ? (
                label('hostOnly')
              ) : selected.length > 0 || mode === 'invite' ? (
                <>
                  {intent?.branch ? label('branchReady') : label('addressed')}
                  {selected.length ? ' · ' + selected.map(speakerName).join(' / ') + ' · ' : ''}
                  {label('share')}
                </>
              ) : (
                <>
                  {label('groupHint')} {history?.total ? history.total.toLocaleString() + ' Token' : ''}
                </>
              )}
            </>
          )}
        </div>
      )}
      {(problem || message) && (
        <div role="alert" className="group-error">
          {problem || message}
          {!problem && last?.failed?.length ? ' · ' + last.failed.map(speakerName).join(' / ') : ''}
        </div>
      )}
    </div>
  )
})
