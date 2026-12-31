import type { RefObject } from 'react'
import type { ChatModelPick } from '../../claude-chat-types'
import type { CollaborationCommand, CollaborationView, Destination, Mode } from '../../collaboration'
import type { Catalog } from './models'

export type Fields = {
  question: string
  quote: string
  pick?: ChatModelPick
  goal: string
  mode: Mode
  targets: Destination[]
  replies: Record<string, string>
  budget: number
  revisions: number
}
export type Prefill = {
  threadId: string
  tab: 'btw' | 'team'
  text: string
  asQuestion?: boolean
  asTeamGoal?: boolean
  target?: Destination
}
export type Send = (c: CollaborationCommand) => Promise<CollaborationView | undefined>
export const empty = (projectId: string): Destination => ({ projectId, threadId: '' })
export const blank = (projectId: string): Fields => ({
  question: '',
  quote: '',
  goal: '',
  mode: 'mail',
  targets: [empty(projectId)],
  replies: {},
  budget: 120000,
  revisions: 1,
})

export type EditProps = {
  threadId: string
  model?: ChatModelPick
  catalog?: Catalog
  editor: RefObject<HTMLTextAreaElement | null>
  fields: Fields
  patch: (values: Partial<Fields>) => void
  pending: boolean
}
