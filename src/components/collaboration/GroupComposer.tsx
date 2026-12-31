import { one, useVoiceState, useWorkspaceVoice, voiceEdit, voiceNumber, voiceShown } from '../../multimodal/workspace-voice'
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CliAgentBackendSettings } from '../../claude-chat-types'
import { isBotHome, isGroupHome, type BotProfile } from '../../bot-profiles'
import {
  groupBotPicks,
  groupHost,
  participantKey,
  sameParticipant,
  type GroupParticipant as Pick,
} from '../../group-members'
import type { CollaborationCommand } from '../../collaboration'
import { isCompactCommand } from '../../chat-preflight'
import { declinedInvitation, discussionRecipients, groupIntent } from '../../group-intent'
import { currentGuests, latestGroup, previousGuests, identity, speakerName, type GroupActivity, type GroupStart } from '../../group-chat'
import { familyLink } from '../../thread-family'
import { modelPickFromRow, modelRowForPick, normalizeModelPick, type ModelPickMenuRow } from '../../model-pick'
import { agyVariant } from '../../reasoning-effort'
import type { ThreadMetadata } from '../types'
import { useThreadChatSelector } from '../chat/thread-chat-state-store'
import { useLabels } from './labels'
import { ModelSelect } from './models'
import { GroupBotInvite } from './GroupBotInvite'
import { GroupReview, ReinviteGroup } from './GroupReview'
import './group.css'

export type GroupHandle = {
  send: (text: string, files: boolean, current?: () => boolean) => Promise<'normal' | 'sent' | 'blocked'>
  open: (mode: 'invite' | 'branch') => void
  branch: (created?: () => void) => Promise<boolean>
  stop: () => Promise<boolean>
  resetAudience: () => void
}
type Props = {
  thread?: ThreadMetadata
  bots?: BotProfile[]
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
const tokenLimits = [50000, 120000, 250000]
const memoryKey = 'agentos.group.model-aliases.v1' + (typeof window!=='undefined' && window.desktop?.workspaceNamespace ? ':'+window.desktop.workspaceNamespace : '')
function preferences(): Record<string, string> {
  try {
    const data = JSON.parse(localStorage.getItem(memoryKey) ?? '{}')
    return data && typeof data === 'object' ? data : {}
  } catch {
    return {}
  }
}

function rosterOf(picks: Pick[], host?: Pick) {
  return [...new Map(picks.filter((p) => !sameParticipant(p, host)).map((p) => [participantKey(p), p])).values()]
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
  { thread, threads, text, host: hostPick, bots, rows, settings, create, navigate, messageThread, focus, locked },
  ref,
) {
  const label = useLabels()
  const id = thread?.id
  const { progress, ready } = useProgress(id)
  const history = useThreadChatSelector(
    id,
    (state) => {
      const group = latestGroup(state.items)
      if (!group) return
      if (group.closed) return { group, total: 0 }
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
  const ended = history?.group.closed ? history.group : undefined
  const last = ended ? undefined : history?.group
  const host = groupHost(hostPick, thread?.bot?.active, bots)
  const botPicks = useMemo(() => groupBotPicks(bots, hostPick), [bots, hostPick])
  const currentPick = (p: Pick) => (p.bot ? (botPicks.find((q) => sameParticipant(p, q)) ?? p) : p)
  const roster = currentGuests(last, host).map(currentPick)
  const privateChat = isBotHome(thread?.projectId)
  const standalone = isGroupHome(thread?.projectId)
  const [mode, setMode] = useState<'invite' | 'branch'>()
  const [choice, choose] = useState<Pick>()
  const [title, rename] = useState('')
  const [invited, setManual] = useState<Pick[]>()
  const manual = invited?.map(currentPick)
  const previous = useRef<{ manual?: Pick[]; budget: number; rounds: number } | undefined>(undefined)
  const [budget, setBudget] = useState(120000)
  const [rounds, setRounds] = useState(1)
  const [problem, fail] = useState('')
  const [prefs, setPrefs] = useState(preferences)
  const hostKey = host && participantKey(host)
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
  const pendingRound = useRef<{ key: string; command: GroupStart } | undefined>(undefined)
  const unusedThread = useRef<string | undefined>(undefined)
  const [pending, setPending] = useState(false)
  const [review, setReview] = useState<'leave' | 'reinvite'>()
  const answerLeave = useRef<((value: boolean) => void) | undefined>(undefined)
  const answer = (value: boolean) => {
    setReview(undefined)
    answerLeave.current?.(value)
    answerLeave.current = undefined
  }
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      answerLeave.current?.(false)
      answerLeave.current = undefined
    }
  }, [])
  const link = familyLink(thread?.creationSource)
  const parent = threads.find(
    (t) =>
      !t.archivedAt &&
      !isBotHome(t.projectId) &&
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
        p.backendId === 'antigravity'
          ? p.providerId + '|' + agyVariant(p.anthropicModel).family
          : participantKey(p)
      if (!unique.has(key) || p.anthropicModel === preferred) unique.set(key, p)
    }
    return [...unique.values(), ...botPicks]
  }, [catalog, settings, botPicks])
  const guests = rosterOf([...roster, ...(manual ?? [])], host)
  const recipients = (body: string) => {
    const compact = isCompactCommand(body)
    const typed = compact ? undefined : groupIntent(body, candidates, guests, host, prefs)
    const result = discussionRecipients(body, typed, compact ? [] : manual, !compact && progress ? roster : undefined)
    // Explicit names in the message take precedence. Never let a click appear to widen that audience.
    return { ...result, fromText: !!typed && !typed.branch && !typed.leave }
  }
  const { request: intent, targets: selected, unresolved, missing, fromText } = recipients(text)
  const visible = rosterOf([...guests, ...selected], host)
  const audience = JSON.stringify([id, host, guests, selected, manual, unresolved, ended?.round, budget, rounds])
  const liveAudience = useRef(audience)
  useLayoutEffect(() => { liveAudience.current = audience }, [audience])
  const toggleBot = (pick: Pick) => {
    if (visible.length >= 3 && !visible.some((p) => sameParticipant(p, pick))) {
      fail(label('groupLimit'))
      return
    }
    const picks = manual ?? selected
    const next = picks.some((p) => sameParticipant(p, pick))
      ? picks.filter((p) => !sameParticipant(p, pick))
      : [...picks, pick]
    setManual(next.length ? next : undefined)
    fail('')
  }
  const resolve = (name: string, p: Pick) => {
    const aliases = { ...prefs, [name]: participantKey(p) }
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
    const unconfirmed = command.kind === 'group' ? 'roundUnconfirmed' : 'error'
    try {
      const result = await window.desktop?.collaborate?.(command)
      if (!result?.ok) {
        if (alive.current) fail(label(result?.error ?? unconfirmed))
        return
      }
      return result.value
    } catch {
      if (alive.current) fail(label(unconfirmed))
      return
    } finally {
      busy.current = false
      if (alive.current) setPending(false)
    }
  }
  // A lost receipt can arrive after the group's history has already changed.
  // Keep both ids and the original reopen marker. Only user choices identify a retry.
  const startGroup = async (request: Omit<GroupStart, 'kind' | 'threadId' | 'id'>, current?: () => boolean) => {
    if (busy.current) return
    const pick = (p: Pick) => [participantKey(p), p.bot?.name, p.backendId, p.providerId, p.anthropicModel, p.reasoningEffort]
    const key = JSON.stringify([id, request.text, pick(request.host), request.members.map(pick),
      request.targets.map(pick), request.budget, request.revisions])
    const retry = pendingRound.current?.key === key ? pendingRound.current.command : undefined
    let threadId = id ?? retry?.threadId ?? unusedThread.current
    if (!threadId) {
      busy.current = true
      setPending(true)
      try {
        threadId = await create()
        unusedThread.current = threadId
      } catch {
        if (alive.current) fail(label('groupCreateFailed'))
        return
      } finally {
        busy.current = false
        if (alive.current) setPending(false)
      }
    }
    if (!threadId || !alive.current) return
    if (liveAudience.current !== audience || (current && !current())) {
      fail(label('groupDraftChanged'))
      return
    }
    const command: GroupStart = retry ?? { ...request, kind: 'group', id: crypto.randomUUID(), threadId }
    pendingRound.current = { key, command }
    unusedThread.current = undefined
    if (!await run(command)) return
    pendingRound.current = undefined
    return threadId
  }

  const open = (next: 'branch' | 'invite', p?: Pick) => {
    if (privateChat) return
    if (next === 'invite' && mode !== 'invite') previous.current = { manual, budget, rounds }
    setMode(next)
    fail('')
    choose(p ?? (next === 'branch' ? hostPick : undefined))
    rename(p ? speakerName(p) + ' · ' + (thread?.title ?? '') : '')
  }
  const branch = async (p = host, name = '', brief?: string, created?: () => void) => {
    const model = normalizeModelPick(p)
    if (standalone) { fail(label('projectBranchOnly')); return false }
    if (!id || !model || privateChat) {
      fail(label('unavailableOwner'))
      return false
    }
    const result = await run({
      kind: 'branch',
      id: crypto.randomUUID(),
      threadId: id,
      pick: model,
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
    if (roster.length === 1) { await leave(); return }
    const result = await run({ kind: 'excludeGuest', threadId: id, round: last.round, pick: p })
    if (result && alive.current) {
      const next = manual?.filter((q) => !sameParticipant(p, q))
      setManual(next?.length ? next : undefined)
    }
  }
  const stop = async () =>
    !id || !progress || !!(await run({ kind: 'stopGroup', threadId: id, round: progress.round }))
  const leave = async () => {
    if (id && last) {
      if (answerLeave.current || busy.current) return false
      const confirmed = await new Promise<boolean>(resolve => {
        answerLeave.current = resolve
        setReview('leave')
      })
      if (!confirmed || !alive.current || !(await run({ kind: 'leaveGroup', threadId: id, round: last.round }))) return false
    }
    setManual(undefined)
    setMode(undefined)
    focus()
    return true
  }
  const reinvite = async (members: Pick[], topic: string) => {
    if (!host || !id || !ended || !topic || !members.length || locked || busy.current) return
    const result = await startGroup({
      reopenAfter: ended.round, text: topic,
      host, members, targets: members, budget, revisions: rounds,
    })
    if (result && alive.current) {
      setReview(undefined)
      setManual(undefined)
      setMode(undefined)
      focus()
    }
  }
  useImperativeHandle(ref, () => ({
    open,
    branch: (created) => branch(host, '', undefined, created),
    stop,
    resetAudience: () => { setManual(undefined); setMode(undefined); fail('') },
    async send(body, files, current) {
      if (busy.current) return 'blocked'
      if (privateChat) return 'normal'
      const { request, targets, unresolved, missing } = recipients(body)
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
      if (missing) {
        fail(label('missingGuest'))
        return 'blocked'
      }
      if (unresolved.length) {
        fail(label('chooseGuest'))
        return 'blocked'
      }
      if (request?.branch && !manual && targets.length === 1) {
        return (await branch(targets[0], body, body)) ? 'sent' : 'blocked'
      }
      const members = rosterOf([...guests, ...targets], host)
      if (
        members.some((p) => p.bot && (!botPicks.some((q) => sameParticipant(p, q)) || !modelRowForPick(rows, p)))
      ) {
        fail(label('botMissing'))
        return 'blocked'
      }
      if (!targets.length || members.length > 3) {
        fail(label('groupLimit'))
        return 'blocked'
      }
      const threadId = await startGroup({
        text: body, host, members, targets,
        ...(ended ? { reopenAfter: ended.round } : {}),
        budget, revisions: rounds,
      }, current)
      if (!threadId) return 'blocked'
      if (alive.current) {
        setManual(undefined)
        setMode(undefined)
        if (!id) navigate(threadId)
        else focus()
      }
      return 'sent'
    },
  }))
  const advanced = useRef<HTMLDetailsElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const groupState = useVoiceState({ mode, budget, choice, title, review })
  const askAgain = () => { fail(''); setReview('reinvite') }
  const showGroup = !!(last || progress || intent || manual || mode === 'invite')
  useWorkspaceVoice(!privateChat && !locked && !pending && !review && [id, mode, budget, ended?.round, parent?.id, roster.map(participantKey)], {
    reinviteList: () => !!ended && !showGroup && voiceEdit(ended.round, askAgain,
      () => groupState.current.review === 'reinvite' && voiceShown('dialog[open] .group-review-member')),
    parentDraft: () => parent && !!link.parentThreadId && messageThread && voiceEdit(parent.id, () => messageThread(parent), () =>
      voiceShown('[data-testid=mode-mail][aria-pressed=true]') &&
      document.querySelector<HTMLSelectElement>('[data-testid=target-thread]')?.value === parent.id),
    childDraft: () => {
      const guest = one(roster, member => !member.bot)
      if (!guest || !id || standalone || mode !== 'invite') return
      return voiceEdit(participantKey(guest), () => open('branch', guest), () => groupState.current.mode === 'branch' &&
        groupState.current.choice === guest && voiceShown('[data-testid=group-branch-title]'))
    },
    tokenLimit: ([amount]) => {
      const limit = voiceNumber(amount)
      if (mode !== 'invite' || !advanced.current || !tokenLimits.includes(limit)) return
      return voiceEdit(limit, () => {
        if (!advanced.current) return false
        advanced.current.open = true
        setBudget(limit)
      }, () => advanced.current?.open && groupState.current.budget === limit)
    },
  }, root)
  if (privateChat) return null
  if (!mode && !history && !progress && !problem && !intent && !manual && !link.parentThreadId && !parent) return null
  const blocked = locked || pending
  const message =
    last?.outcome && last.outcome !== 'done'
      ? label(last.outcome)
      : last && !last.outcome && !progress && ready
        ? label('groupInterrupted')
        : ''
  const hostOnly = manual?.length === 0
  const branchIntent = intent?.branch && !manual
  const ending = !!intent?.leave && !hostOnly
  const selectionLocked = fromText || ending
  const conflict = !!manual?.length && declinedInvitation(text) && !ending
  const targetWarning = branchIntent && standalone ? label('projectBranchOnly') : missing ? label('missingGuest') : unresolved.length ? label('resolveHint')
    : conflict ? label('invitationConflict') : ''
  const warning = problem || (!progress && message)
  const waiting = progress?.pending.map(speakerName).join(' / ')
  const reply = ending ? label('checkEnd') : targetWarning || (branchIntent ? label('branchReady')
    : selected.length ? label('addressed') : hostOnly ? label('hostOnly') : label('defaultReply'))
  return (
    <div ref={root} className="group-composer" data-testid="group-composer">
      {review === 'leave' && <GroupReview title={label('endQuestion')} cancel={() => answer(false)}>
        <p>{label('endNotice')}</p>
        <p>{label('recipient')} · {host?.bot?.name ?? label('ordinaryAssistant')}{host && ' · ' + host.anthropicModel}</p>
        <footer>
          <button type="button" className="btn btn-ghost" data-mm-label={label('cancel')}
            data-testid="group-leave-cancel" onClick={() => answer(false)}>{label('cancel')}</button>
          <button type="button" className="btn btn-primary" data-mm-label={label('endConfirm')}
            data-mm-sensitive="true" data-testid="group-leave-confirm" onClick={() => answer(true)}>{label('endConfirm')}</button>
        </footer>
      </GroupReview>}
      {ended && review === 'reinvite' && <ReinviteGroup key={ended.round} host={host}
        guests={previousGuests(ended, host).map(currentPick)}
        available={p => !!modelRowForPick(rows, p) && (!p.bot || botPicks.some(q => sameParticipant(p, q)))}
        busy={pending} locked={locked || !modelRowForPick(rows, host)} error={problem}
        cancel={() => { setReview(undefined); fail(''); focus() }}
        submit={(members, topic) => void reinvite(members, topic)} />}
      {ended && !showGroup && (
        <div className="group-line group-ended">
          <span role="status" data-testid="group-recipient" title={host && identity(host)}>
            {label('recipient')} · <strong>{host?.bot?.name ?? label('ordinaryAssistant')}</strong>
            {host && ' · ' + host.anthropicModel}
          </span>
          <button type="button" className="group-reinvite" data-mm-label={label('reinvite')}
            data-testid="group-reinvite" disabled={blocked} onClick={askAgain}>
            {label('reinvite')}
          </button>
        </div>
      )}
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
        <div className="group-line group-audience">
          <span title={host && identity(host)}>
            {label('host')} · <strong>{host ? speakerName(host) : '—'}</strong>
          </span>
          {visible.map((p) => (
            <button
              type="button"
              key={participantKey(p)}
              className="group-guest"
              data-bot-id={p.bot?.id}
              data-addressed={selected.some((x) => sameParticipant(x, p))}
              data-mm-label={identity(p)}
              title={fromText ? label('typedAudience') : identity(p)}
              disabled={blocked || selectionLocked}
              aria-pressed={selected.some((x) => sameParticipant(x, p))}
              onClick={() => {
                const next = selected.some((x) => sameParticipant(x, p))
                  ? selected.filter((x) => !sameParticipant(x, p))
                  : [...selected, p]
                setManual(next.length || intent ? next : undefined)
                fail('')
                focus()
              }}
            >
              {speakerName(p)}
            </button>
          ))}
          {(selected.length > 0 || unresolved.length > 0 || !!manual) && (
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
          {visible.length > 1 && (
            <button
              type="button"
              data-mm-label={label('askGroup')}
              data-testid="group-ask-everyone"
              title={fromText ? label('typedAudience') : label('askGroup')}
              disabled={blocked || selectionLocked}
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
              className="group-manage"
              aria-expanded={mode === 'invite'}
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
      {showGroup && (
        <div className="group-status">
          <div role="status" data-testid="group-audience">
            {progress && <strong>{waiting ? label('pendingGuest') + ' · ' + waiting : label('discussing')}</strong>}
            {progress && !ending && !branchIntent && !targetWarning && <span className="group-warning">{label('redirectWarning')}</span>}
            {(!progress || text.trim() || selected.length > 0) && <>
              <strong>{reply}{!targetWarning && !ending && selected.length > 0 && ' · ' + selected.map(speakerName).join(' / ')}</strong>
              {!targetWarning && !ending && !branchIntent && <>
                {selected.length > 1 && <span>{label('moderatorReview')}</span>}
                {fromText ? <span>{label(hostOnly ? 'hostOverride' : 'typedAudience')}</span>
                  : !selected.length && !hostOnly && visible.length > 0 && <span>{label(visible.length > 1 ? 'groupHint' : 'singleHint')}</span>}
                {selected.length > 0 && <span>{label(ended ? 'reinviteScope' : 'sharedHistory')}</span>}
              </>}
            </>}
          </div>
          <details className="group-info">
            <summary data-mm-label={label('groupUsage')}>{label('groupUsage')}</summary>
            {progress ? <span>{progress.calls} {label('calls')} · {progress.spent.toLocaleString()} / {progress.budget.toLocaleString()} Token · </span>
              : !!history?.total && <span>{label('lastRound')} {history.total.toLocaleString()} Token · </span>}
            {label(ended ? 'reinviteScope' : 'share')}
          </details>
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
                const p = choices.find((q) => participantKey(q) === e.target.value)
                if (p) resolve(name, p)
              }}
            >
              <option value="" disabled>
                {label('select')}
              </option>
              {choices.map((p) => (
                <option key={participantKey(p)} value={participantKey(p)}>
                  {identity(p)}
                  {p.bot ? ' · ' + (bots?.find((b) => b.id === p.bot?.id)?.role || p.bot.id) : ''}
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
          {mode === 'invite' && bots && (
            <GroupBotInvite
              profiles={bots}
              candidates={botPicks.filter((p) => !sameParticipant(p, host))}
              selected={selected}
              rows={rows}
              disabled={blocked}
              selectionLocked={selectionLocked}
              onToggle={toggleBot}
              onDone={() => {
                setMode(undefined)
                fail('')
                focus()
              }}
            />
          )}
          <ModelSelect
            catalog={{
              rows: mode === 'branch' ? rows : rows.filter((r) => !sameParticipant(modelPickFromRow(r), host)),
              settings,
            }}
            value={choice}
            change={choose}
            disabled={blocked || (mode === 'invite' && selectionLocked)}
          />
          {mode === 'invite' && (
            <>
              <details ref={advanced} className="group-advanced">
                <summary data-mm-label={label('groupSettings')}>{label('groupSettings')}</summary>
                <div className="group-line">
                  <label>
                    {label('budgetLabel')}{' '}
                    <select
                      data-mm-label={label('budgetLabel')}
                      disabled={blocked}
                      value={budget}
                      onChange={(e) => setBudget(Number(e.target.value))}
                    >
                      {tokenLimits.map((n) => (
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
                      disabled={blocked}
                      value={rounds}
                      onChange={(e) => setRounds(Number(e.target.value))}
                    >
                      {[0, 1, 2].map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <span>{label('cap')}</span>
              </details>
              {id &&
                roster.map((p) => (
                  <div key={participantKey(p)} className="group-line">
                    <span title={identity(p)}>{identity(p)}</span>
                    <button
                      type="button"
                      data-mm-label={label('removeGuest')}
                      data-testid="group-remove"
                      disabled={blocked || !!progress || selectionLocked}
                      onClick={() => void exclude(p)}
                    >
                      {label('removeGuest')}
                    </button>
                    {!standalone && !p.bot && (
                      <button
                        type="button"
                        data-mm-label={label('branchFrom')}
                        data-testid="guest-branch"
                        onClick={() => open('branch', p)}
                      >
                        {label('branchFrom')}
                      </button>
                    )}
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
              disabled={blocked || !choice || (mode === 'invite' && selectionLocked)}
              onClick={() => {
                if (mode === 'branch') {
                  void branch(choice, title)
                  return
                }
                if (!choice) return
                if (visible.length >= 3 && !visible.some((p) => sameParticipant(p, choice))) {
                  fail(label('groupLimit'))
                  return
                }
                setManual(rosterOf([...(manual ?? selected), choice], host))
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
              data-testid="group-options-cancel"
              disabled={blocked}
              onClick={() => {
                if (mode === 'invite' && previous.current) {
                  setManual(previous.current.manual)
                  setBudget(previous.current.budget)
                  setRounds(previous.current.rounds)
                }
                setMode(undefined)
                fail('')
                focus()
              }}
            >
              {label('cancel')}
            </button>
            {mode === 'branch' && <span>{label('branchNote')}</span>}
          </div>
        </div>
      )}
      {warning && warning !== targetWarning && (
        <div role="alert" className="group-error">
          {warning}
          {!problem && last?.failed?.length ? ' · ' + last.failed.map(speakerName).join(' / ') : ''}
        </div>
      )}
    </div>
  )
})
