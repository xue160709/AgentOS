import type { ChatModelPick } from './claude-chat-types'

export type Peer = { threadId: string; projectId: string; title: string; project: string; pick?: ChatModelPick }
export type Destination =
  | { projectId: string; threadId: string }
  | { projectId: string; pick: ChatModelPick; title: string }
export type Mode = 'mail' | 'ask' | 'team'
export type Line = {
  kind: 'mail' | 'reply' | 'plan' | 'task' | 'answer' | 'review' | 'summary' | 'question'
  from: string
  to?: string
  text: string
  time: number
  tokens?: number
}
export type Discussion = {
  id: string
  mode: Mode
  owner: Peer
  peers: Peer[]
  created: number
  state: 'running' | 'delivered' | 'done' | 'stopped' | 'decision'
  reason?: string
  lines: Line[]
  active: string[]
  budget: number
  spent: number
  calls: number
  revisions: number
  unread: string[]
}
export type AsideTurn = {
  id: string
  question: string
  quote?: string
  answer?: string
  tokens?: number
  pick: ChatModelPick
  state: 'running' | 'done' | 'failed' | 'stopped'
  reason?: string
}
export type Aside = { turns: AsideTurn[]; promoted?: string }
export type CollaborationView = {
  revision: number
  aside: Aside
  discussions: Discussion[]
  unread: string[]
  createdThread?: string
  group?: import('./group-chat').GroupActivity
}
export type CollaborationNotice = { revision: number; unread?: string[]; groupThreadId?: string }
export type CollaborationCommand =
  | { kind: 'inbox' }
  | import('./group-chat').GroupStart
  | { kind: 'stopGroup' | 'leaveGroup'; threadId: string; round: string }
  | { kind: 'excludeGuest'; threadId: string; round: string; pick: import('./group-members').GroupParticipant }
  | { kind: 'detach' | 'groupStatus'; threadId: string }
  | { kind: 'branch'; threadId: string; id: string; pick: ChatModelPick; title: string; brief?: string }
  | ({ threadId: string } & (
      | { kind: 'get' | 'clear' | 'read' }
      | { kind: 'stop' | 'promote'; id: string }
      | { kind: 'btw'; id: string; question: string; quote?: string; pick: ChatModelPick }
      | { kind: 'reply'; id: string; discussion: string; text: string }
      | {
          kind: 'start'
          id: string
          mode: Mode
          text: string
          targets: Destination[]
          budget: number
          revisions: number
        }
    ))
export type CollaborationAPI = {
  collaborate?: (
    input: CollaborationCommand,
  ) => Promise<{ ok: true; value: CollaborationView } | { ok: false; error: string }>
  onCollaborationChanged?: (handler: (notice: CollaborationNotice) => void) => () => void
}
