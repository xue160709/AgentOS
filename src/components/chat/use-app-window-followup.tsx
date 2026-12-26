import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { ProjectAppWindowTarget } from '../../project-chat-contract'
import type { WorkspaceThread } from '../types'
import { AppWindowSession, windowTextPolicy, type PendingWindowDrafts } from './app-window-session'

export type WindowFollowup = {
  controls?: ReactNode
  issue?: string
  textOnly?: ReturnType<typeof windowTextPolicy>
  send?: (text: string, version: string, accept: () => void) => Promise<boolean>
}

const noSubscription = () => () => {}
const noState = () => undefined

export function useAppWindowFollowup(
  projectId: string, routeGeneration: number | undefined, thread: WorkspaceThread | undefined, en: boolean,
): WindowFollowup | undefined {
  const forward = window.projectChat?.appFollowup
  const threadId = !thread?.archivedAt ? thread?.id : undefined
  const drafts = useRef<PendingWindowDrafts>(new Map())
  const session = useMemo(() => forward && threadId && routeGeneration
    ? new AppWindowSession({projectId, threadId, routeGeneration}, forward, drafts.current) : undefined,
    [forward, projectId, routeGeneration, threadId])
  const view = useSyncExternalStore(session?.watch ?? noSubscription, session?.state ?? noState)
  const [choice, choose] = useState<{ session: AppWindowSession; target: ProjectAppWindowTarget; value: string }>()
  const messages = thread?.chatState.items
  const tail = messages?.[messages.length - 1]
  const latest = tail?.type === 'message' ? JSON.stringify([tail.id, tail.status]) : ''
  const last = useRef({session, latest})
  useEffect(() => {
    // 存量对话也可能从另一个界面被应用接管。只在切换轮次、终态和窗口重新聚焦时复核。
    if (session && last.current.session === session && latest !== last.current.latest) void session.refresh()
    last.current = {session, latest}
  }, [session, latest])
  useEffect(() => {
    if (!session) return
    const recheck = () => void session.refresh()
    window.addEventListener('focus', recheck)
    return () => window.removeEventListener('focus', recheck)
  }, [session])
  if (!session || !view) return
  if (view.kind === 'ordinary') {
    if (thread?.bot?.active || tail?.type !== 'message' || (!tail.bot && !tail.group)) return
    return {controls: <div className="chat-window__reply">{en ? 'Sending to the regular assistant in this chat.' : '本次将发送给当前对话的普通助手。'}</div>}
  }
  if (view.kind === 'checking') return { issue: en ? 'Checking the recipient…' : '正在确认接收方…' }
  if (view.kind !== 'ready') {
    const retry = en ? 'Check again' : '重新检查'
    return {
      issue: en ? 'Could not confirm who will receive this reply. Your draft is safe.' : '无法确认接收方，已保留草稿。',
      controls: <div className="chat-window__reply"><button type="button" className="btn" data-mm-label={retry}
        onClick={() => void session.refresh()}>{retry}</button></div>,
    }
  }
  const target = view.target
  const selected = choice?.session === session ? windowRecipient(target, choice.target, choice.value) : ''
  const managed = target.kind !== 'chat' || selected === 'app'
  const member = target.members.find(item => item.id === selected)
  const nativeName = tail?.type === 'message' && tail.role === 'assistant' ? tail.bot?.name : undefined
  const controls = <WindowReplyTarget target={target} en={en} botName={nativeName} selected={selected}
    select={value => choose({session, target, value})} />
  const waiting = target.busy ? (en ? 'Waiting for the current reply…' : '正在等待本轮回复…') : undefined
  if (!managed) return { controls, issue: waiting }
  const issue = waiting ?? (target.kind === 'group' && !member
      ? target.members.length ? (en ? 'Only the selected member will reply.' : '请选择一位成员，只有该成员会回复。')
        : (en ? 'No available members in this discussion.' : '本次讨论已无可点名成员。')
      : undefined)
  return { controls, issue, textOnly: windowTextPolicy(target.kind, en),
    send: (text, version, accept) => session.send(text, version, accept, target.kind === 'group' ? member?.id : undefined, target.runId),
  }
}

// 讨论的收件人只对该轮有效，即使同名也不自动改选其他成员。
export function windowRecipient(target: ProjectAppWindowTarget, previous: ProjectAppWindowTarget, choice: string) {
  if (target.kind !== previous.kind || target.appName !== previous.appName) return ''
  if (target.kind === 'chat') return choice === 'app' ? choice : ''
  return previous.runId === target.runId && target.members.some(row => row.id === choice) ? choice : ''
}

/** 旧对话仍默认由原生聊天接收，只有用户选择应用追问后，回答才回传给对应应用。 */
export function WindowReplyTarget({target, selected, select, botName, en}: {
  target: ProjectAppWindowTarget
  selected: string
  select: (member: string) => void
  botName?: string
  en: boolean
}) {
  const app = target.appName || (en ? 'the project app' : '项目应用')
  const group = target.kind === 'group'
  const label = group ? (en ? 'Ask one member' : '点名追问') : (en ? 'Send to' : '发送给')
  const managed = target.kind !== 'chat' || selected === 'app'
  return <div className="chat-window__reply" data-testid="project-app-followup">
    {target.kind === 'bot'
      ? <strong>{en ? 'Ask ' : '追问 '}{target.members[0]?.name || botName || 'Bot'}</strong>
      : <label>{label}
          <select data-mm-label={label} aria-label={label} disabled={target.busy} value={selected}
            onChange={event => select(event.target.value)}>
            {group ? <>
              <option value="" disabled>{en ? 'Choose one member' : '选择一位成员'}</option>
              {target.members.map(m => <option value={m.id} key={m.id}>{m.name}</option>)}
            </> : <>
              <option value="">{en ? 'This chat only' : '仅当前聊天'}</option>
              <option value="app">{app}</option>
            </>}
          </select>
        </label>}
    {managed && <span>{en ? 'Replies go back to ' + app + '.' : '回复会返回「' + app + '」。'}</span>}
    {managed && <span id="project-app-reply-rules">{windowTextPolicy(target.kind, en)?.notice}</span>}
    {managed && target.failed && <span role="status">{en ? 'Last run incomplete. Check before trying again.' : '上次执行未完成，请核对后再发。'}</span>}
  </div>
}
