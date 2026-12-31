import { createSnapshotAnchor, type ActionContext, type ActionExecutionResult, type CommandEnvelope, type InteractionSnapshot, type ResolvedInteraction } from '@xue160709/omni-ui-core'
import { workspaceCommands, type WorkspaceOp, type WorkspaceRequest } from './workspace-commands'
import type { TranslateFn } from './voice-result'

export type VoiceRun = {
  cancelled: () => boolean
  wait: (read: () => unknown, timeout?: number) => Promise<boolean>
}
export type VoicePlan = {
  key: string
  label?: string
  run: (context: VoiceRun) => boolean | Promise<boolean>
}
export type VoiceHandlers = Partial<Record<WorkspaceOp, (args: string[]) => VoicePlan | null | undefined | false>>
export type VoiceOwner = { stamp: object; handlers: VoiceHandlers; visible: (modal: Element | null) => boolean }
type Bound = {
  id: string; token: string; owner: VoiceOwner; stamp: object; request: WorkspaceRequest
  pageId: string; key: string; label?: string; started: boolean
}
type Capture = Set<object>
const prefix = 'workspace.'

// Keep arguments and the actual business object inside the current React root.
// The SDK command sees only the single-use reference, never a path, selection or draft.
export class WorkspaceBindings {
  private owners = new Set<VoiceOwner>()
  private byOperation = new Map<WorkspaceOp, Set<VoiceOwner>>()
  constructor(private readonly activeModal: () => Element | null = () => null) {}
  private active?: Bound
  private listeners = new Set<() => void>()
  private signature = ''
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => { this.listeners.delete(fn) }
  }
  snapshot = () => this.signature
  private refresh() {
    const signature = [...this.byOperation.keys()].sort().join(',')
    if (this.signature === signature) return
    this.signature = signature
    for (const fn of this.listeners) fn()
  }
  register(owner: VoiceOwner) {
    const names = Object.keys(owner.handlers) as WorkspaceOp[]
    const before = this.byOperation.size
    this.owners.add(owner)
    for (const name of names) {
      let targets = this.byOperation.get(name)
      if (!targets) this.byOperation.set(name, targets = new Set())
      targets.add(owner)
    }
    if (before !== this.byOperation.size) this.refresh()
    return () => {
      this.owners.delete(owner)
      if (this.active?.owner === owner && !this.active.started) this.active = undefined
      const size = this.byOperation.size
      for (const name of names) {
        const targets = this.byOperation.get(name)
        targets?.delete(owner)
        if (!targets?.size) this.byOperation.delete(name)
      }
      if (size !== this.byOperation.size) this.refresh()
    }
  }
  capture(): Capture {
    const modal = this.activeModal()
    const stamps = new Set<object>()
    for (const owner of this.owners) if (owner.visible(modal)) stamps.add(owner.stamp)
    return stamps
  }
  end(id?: string) {
    if (id && this.active?.id === id) this.active = undefined
  }
  private find({ op, args }: WorkspaceRequest) {
    let match: { owner: VoiceOwner; plan: VoicePlan } | undefined
    const modal = this.activeModal()
    for (const owner of this.byOperation.get(op) ?? []) {
      const bind = owner.handlers[op]
      if (!bind || !owner.visible(modal)) continue
      const plan = bind(args)
      if (!plan) continue
      if (match) return
      match = { owner, plan }
    }
    return match
  }
  resolve(request: WorkspaceRequest, snapshot: InteractionSnapshot, id: string, origin?: Capture): ResolvedInteraction | undefined {
    const match = this.find(request)
    if (!match || !snapshot.page || (origin && !origin.has(match.owner.stamp))) return
    const { owner, plan } = match
    const token = crypto.randomUUID()
    const pageId = snapshot.page.id
    this.active = { id, request, token, owner, stamp: owner.stamp, key: plan.key, label: plan.label, pageId, started: false }
    return {
      status: 'resolved', utterance: workspaceCommands[request.op].zh, confidence: 1,
      actionId: prefix + request.op, targetId: pageId, params: { token },
      provenance: {
        turnId: 'voice_' + id, anchor: createSnapshotAnchor(snapshot), resolvedAt: Date.now(),
        source: { modality: 'voice', resolverIds: ['agentos-workspace'], modelGenerated: false },
      },
    }
  }
  private current(command?: CommandEnvelope) {
    const b = this.active
    if (!b || b.started || !command || command.kind !== 'domain' || command.turnId !== 'voice_' + b.id ||
      command.targetId !== b.pageId || command.actionId !== prefix + b.request.op ||
      Object.keys(command.params).length !== 1 || command.params.token !== b.token ||
      b.owner.stamp !== b.stamp || !this.owners.has(b.owner)) return
    const result = this.find(b.request)
    if (!result || result.owner !== b.owner || result.plan.key !== b.key || result.plan.label !== b.label) return
    return { b, plan: result.plan }
  }
  preview(command: CommandEnvelope, locale: 'zh' | 'en', t: TranslateFn) {
    const { b } = this.current(command) ?? {}
    if (!b || !workspaceCommands[b.request.op].confirm) return { error: t('multimodal.candidateExpired') }
    const action = workspaceCommands[b.request.op][locale]
    const target = b.label || b.request.args.filter(Boolean).join(' · ')
    return { key: b.token, message: t('multimodal.workspaceConfirm', { action: target ? action + ' · ' + target : action }) }
  }
  async execute(op: WorkspaceOp, actionToken: unknown, context: ActionContext, locale: 'zh' | 'en', t: TranslateFn): Promise<ActionExecutionResult> {
    const current = this.current(context.command)
    if (!current || current.b.request.op !== op || current.b.token !== actionToken || context.signal?.aborted) {
      return { status: 'rejected', code: 'target_missing', reason: t('multimodal.candidateExpired') }
    }
    const { b, plan } = current
    b.started = true
    const cancelled = () => this.active !== b || !!context.signal?.aborted
    const wait = async (read: () => unknown, timeout = 2300) => {
      const deadline = Date.now() + timeout
      while (!cancelled()) {
        if (read()) return true
        if (Date.now() >= deadline) return false
        await new Promise<void>(resolve => setTimeout(resolve, 32))
      }
      return false
    }
    try {
      const ok = await plan.run({ cancelled, wait })
      if (ok && !cancelled()) return { status: 'changed', message: workspaceCommands[op][locale] }
      return { status: 'unverified', reason: t('multimodal.checkOutcome') }
    } catch {
      return { status: 'rejected', reason: t('multimodal.executionFailed') }
    }
  }
}
