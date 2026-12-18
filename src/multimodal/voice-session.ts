import { flushSync } from 'react-dom'
import type {
  CommandEnvelope, InteractionApi, InteractionSnapshot, ResolvedInteraction,
} from '@xue160709/omni-ui-react'
import type { VoiceCommandExecutionResult, VoiceCommandRequestEvent, VoiceCommandResponseRequest } from '../desktop-types'
import type { WorkspaceProject, WorkspaceThread } from '../components/types'
import { providerHasCredential } from '../model-pick'
import { agentOsMultimodalConfig, takeIntentFailure } from './config'
import { explicitVoiceSelection } from './voice-selection'
import { classifyVoiceAutoRoute, isComposerQuestion, normalizeVoiceCommand, voiceSafetyBlock } from './voice-routing'
import { executionMessage, mapSubmitResult, type TranslateFn } from './voice-result'

type Result = Omit<VoiceCommandExecutionResult, 'id'>
export type CommandPreview = { message: string; key: string } | { error: string }
export type VoiceContext = {
  api: InteractionApi
  t: TranslateFn
  projects: WorkspaceProject[]
  threads: WorkspaceThread[]
  preview: (command: CommandEnvelope) => Promise<CommandPreview>
  submitChat: (text: string) => Promise<boolean>
}
type Choice = { id: string; label: string; resolution: ResolvedInteraction; ordinal?: number }
type Pending = {
  requestId: string
  turnId?: string
  scope: string
  expires: number
} & (
  | { kind: 'choose'; choices: Choice[] }
  | { kind: 'confirm'; command: CommandEnvelope; key: string }
)

function targetLabel(ctx: VoiceContext, snapshot: InteractionSnapshot, resolution: ResolvedInteraction) {
  const target = snapshot.visibleObjects.find((item) => item.id === resolution.targetId)
  const id = target?.entity?.id
  if (target?.entity?.type === 'thread') {
    const thread = ctx.threads.find((item) => item.id === id)
    const project = ctx.projects.find((item) => item.id === thread?.projectId)
    return [target.label, project?.name, '#' + (target.state?.index ?? id)].filter(Boolean).join(' · ')
  }
  if (target?.entity?.type === 'project') {
    return [target.label, ctx.projects.find((item) => item.id === id)?.path].filter(Boolean).join(' · ')
  }
  const { modelName, serverName, skillName } = resolution.params ?? {}
  return [target?.label, id, modelName ?? serverName ?? skillName].filter(Boolean).join(' · ')
}

function scopeOf(snapshot: InteractionSnapshot, targets: (string | undefined)[] = []) {
  const state = snapshot.page?.state
  return JSON.stringify([
    snapshot.page?.id, state?.activeViewId, state?.settingsCategory, state?.activeProjectId, state?.activeThreadId,
    targets.map((id) => {
      const target = snapshot.visibleObjects.find((item) => item.id === id)
      return target && [id, target.label, target.entity?.type, target.entity?.id, target.state?.projectId,
        target.state?.archived, target.state?.disabled, target.state?.running, target.state?.index]
    }),
  ])
}

function allowed(resolution: ResolvedInteraction, snapshot: InteractionSnapshot): boolean {
  const { actionId, targetId, confidence, primitiveAction } = resolution
  const policy = agentOsMultimodalConfig.llm?.modelActionPolicy
  if (!actionId || !targetId || primitiveAction || !policy?.actionIds?.includes(actionId)) return false
  const spec = snapshot.actionSpecs[actionId]
  const target = snapshot.visibleObjects.find((item) => item.id === targetId)
  if (!spec?.voiceCallable || !target?.actions?.includes(actionId)) return false
  if (resolution.provenance?.source.modelGenerated && (!spec.modelCallable || confidence < (policy.minConfidence ?? 0.7))) return false
  const type = spec.attachTo?.entityType
  if (!type) return true
  const key = type === 'thread' ? 'threadId' : type === 'project' ? 'projectId' : 'taskCardId'
  const id = resolution.params?.[key]
  if (id !== undefined && (typeof id !== 'string' || !id.trim())) return false
  if (target.entity) return target.entity.type === type && (!id || id === target.entity.id)
  if (target.role !== 'page') return false
  const visible = id && snapshot.visibleObjects.some((item) => item.entity?.type === type && item.entity.id === id)
  if (type === 'task-card') return !id || !!visible
  const current = snapshot.page?.state?.[type === 'thread' ? 'activeThreadId' : 'activeProjectId']
  // paramsFrom can fill the active id even when a proposed named target is
  // absent. Only a genuine current-object request may rely on that fallback.
  if (id && id !== current) return !!visible
  return !!current && /当前|这个|本项目|current|this/i.test(resolution.utterance)
}

// The main process serializes voice requests. Keep the chosen turn, its command
// and its anchor together; lastResolution can already belong to another input.
export class VoiceCommandSession {
  private active?: string
  private pending?: Pending
  private resolvingTurn?: string

  constructor(private readonly context: () => VoiceContext) {}

  dispose() {
    this.cancelTurn()
    this.active = undefined
  }

  private cancelTurn() {
    const { api } = this.context()
    const turnId = this.pending?.turnId ?? this.resolvingTurn
    if (turnId && api.getTurn(turnId)) api.cancelTurn(turnId, 'Voice request cancelled or expired.')
    this.pending = undefined
    this.resolvingTurn = undefined
  }

  private reply(id: string, result: Result) {
    if (this.active !== id) return
    if (result.status !== 'needs_confirmation' && result.status !== 'needs_clarification') {
      this.active = undefined
      this.pending = undefined
      this.resolvingTurn = undefined
    }
    void window.desktop?.sendVoiceCommandResult?.({ id, ...result }).catch(() => { /* Main owns timeout and retry policy. */ })
  }

  private fail(id: string, message: string, status: 'failed' | 'unsupported' = 'failed') {
    if (id !== this.active) return
    this.cancelTurn()
    this.reply(id, { status, message })
  }

  async submit({ id, utterance, mode }: VoiceCommandRequestEvent) {
    if (this.active) return
    this.active = id
    const { api, t, submitChat } = this.context()
    try {
      const text = normalizeVoiceCommand(utterance)
      if ((mode === 'command' && isComposerQuestion(text)) || (mode !== 'chat' && !text)) return this.fail(id, t('multimodal.unrecognized'), 'unsupported')
      const block = mode !== 'chat' && voiceSafetyBlock(text)
      if (block) return this.fail(id, t('multimodal.' + block), 'unsupported')
      const route = mode === 'auto' ? classifyVoiceAutoRoute(utterance) : mode
      if (route !== 'command') {
        const ok = await submitChat(utterance.trim())
        return this.reply(id, {
          status: ok ? 'success' : 'failed',
          message: ok ? t(route === 'agent_task' ? 'multimodal.agentTaskSubmitted' : 'multimodal.chatSubmitted') : t('multimodal.chatSubmitFailed'),
        })
      }

      // Let omni-ui prune focus on a just-archived object before the anchor is
      // captured. Never re-anchor a command after the user sees its preview.
      flushSync(() => api.recordEvent({ modality: 'voice', type: 'voice.asr.final', timestamp: Date.now() }))
      const snapshot = api.getSnapshot()
      const { rules } = agentOsMultimodalConfig
      const selection = explicitVoiceSelection(text, snapshot, Array.isArray(rules) ? rules : rules?.rules ?? [], id)
      if (selection?.kind === 'blocked') return this.fail(id, t('multimodal.' + selection.reason, { url: '' }), 'unsupported')
      if (selection?.kind === 'choose') return this.ask(id, snapshot, selection.options)
      if (selection?.kind === 'resolved') return await this.dispatch(id, selection.resolution, snapshot)

      const resolving = api.resolveText(text)
      this.resolvingTurn = api.getActiveTurn()?.id
      const { resolution, snapshot: original } = await resolving
      if (this.active !== id) return
      const turnId = resolution.provenance?.turnId
      const issue = takeIntentFailure(turnId ?? this.resolvingTurn)
      if (issue) return this.fail(id, t(issue === 'provider_unconfigured' ? 'multimodal.intentUnavailable' : 'multimodal.intentFailed'), 'unsupported')
      if (scopeOf(original) !== scopeOf(api.getSnapshot())) return this.fail(id, t('multimodal.candidateExpired'))
      if (resolution.status === 'needs_clarification' && turnId) {
        const turn = api.getTurn(turnId)
        const candidates = turn?.clarification?.candidates ?? []
        const choices = candidates.map((candidate, index) => ({
          ...resolution, status: 'resolved' as const, targetId: candidate.targetId, actionId: candidate.actionId,
          params: candidate.params, primitiveAction: candidate.primitiveAction, ordinal: index + 1,
          rejected: candidate.rejected,
        })).filter((choice) => !choice.rejected && allowed(choice, original))
        if (choices.length) return this.ask(id, original, choices, turnId)
      }
      if (resolution.status !== 'resolved' || !allowed(resolution, original)) {
        const settings = await window.claudeChat?.getSettings?.().catch(() => undefined)
        const configured = settings?.settings.providers.some(providerHasCredential) || settings?.env.hasApiKey || settings?.env.hasAuthToken
        return this.fail(id, t(configured ? 'multimodal.unrecognized' : 'multimodal.intentUnavailable'), 'unsupported')
      }
      await this.dispatch(id, resolution, original)
    } catch {
      this.fail(id, t('multimodal.executionFailed'))
    }
  }

  private ask(id: string, snapshot: InteractionSnapshot, options: (ResolvedInteraction & { ordinal?: number })[], turnId?: string) {
    const ctx = this.context()
    const choices = options.map((resolution, index) => {
      const { actionId, params } = resolution
      const action = params?.pinned === false && (actionId === 'thread.pin' || actionId === 'project.pin')
        ? ctx.t(actionId === 'thread.pin' ? 'multimodal.unpinThread' : 'multimodal.unpinProject')
        : snapshot.actionSpecs[actionId ?? '']?.title
      const label = targetLabel(ctx, snapshot, resolution)
      return { id: id + '-' + index, label: [action, label].filter(Boolean).join(' · '), resolution, ordinal: resolution.ordinal }
    })
    this.pending = {
      kind: 'choose', requestId: id, turnId, choices, expires: Date.now() + 30_000,
      scope: scopeOf(snapshot, choices.map((item) => item.resolution.targetId)),
    }
    this.reply(id, { status: 'needs_clarification', message: ctx.t('multimodal.needsClarification'),
      candidates: choices.map(({ id, label }) => ({ id, label })) })
  }

  private async dispatch(id: string, resolution: ResolvedInteraction, snapshot: InteractionSnapshot) {
    const { api, t } = this.context()
    const targets = [resolution.targetId]
    if (id !== this.active) return
    if (!allowed(resolution, snapshot) || scopeOf(snapshot, targets) !== scopeOf(api.getSnapshot(), targets)) {
      return this.fail(id, t('multimodal.candidateExpired'))
    }
    this.resolvingTurn = resolution.provenance?.turnId
    const result = await api.dispatchResolution(resolution)
    const command = result.pendingCommand
    if (id !== this.active) {
      if (command) api.cancelTurn(command.turnId)
      return
    }
    if (!command) return this.reply(id, mapSubmitResult(result, api.getSnapshot(), t))

    const preview = await this.context().preview(command)
    if (id !== this.active) return
    if ('error' in preview) return this.fail(id, preview.error)
    if (scopeOf(snapshot, targets) !== scopeOf(api.getSnapshot(), targets)) return this.fail(id, t('multimodal.candidateExpired'))
    this.pending = {
      kind: 'confirm', requestId: id, turnId: command.turnId, command, key: preview.key,
      scope: scopeOf(snapshot, targets), expires: command.createdAt + 30_000,
    }
    this.reply(id, { status: 'needs_confirmation', message: preview.message })
  }

  async respond({ id, action, candidateId }: VoiceCommandResponseRequest) {
    if (id !== this.active) return
    const { api, t } = this.context()
    const pending = this.pending
    if (action === 'cancel') return this.fail(id, t('multimodal.cancelled'))
    if (!pending || pending.requestId !== id) return
    this.pending = undefined
    const ids = pending.kind === 'confirm' ? [pending.command.targetId] : pending.choices.map((item) => item.resolution.targetId)
    const valid = () => this.active === id && Date.now() < pending.expires &&
      pending.scope === scopeOf(api.getSnapshot(), ids) && (!pending.turnId || api.getActiveTurn()?.id === pending.turnId)
    try {
      if (!valid()) return this.fail(id, t('multimodal.candidateExpired'))
      if (pending.kind === 'confirm' && action === 'confirm') {
        const { command } = pending
        const turn = api.getTurn(command.turnId)
        const preview = await this.context().preview(command)
        if (!valid() || turn?.pendingCommand?.commandId !== command.commandId || 'error' in preview || preview.key !== pending.key) {
          return this.fail(id, t('multimodal.candidateExpired'))
        }
        const result = await api.confirmTurn(command.turnId)
        const invalid = result.validation && !result.validation.ok ? result.validation.code : undefined
        const changed = invalid && ['context_changed', 'state_changed', 'focus_changed', 'target_missing', 'confirmation_expired'].includes(invalid)
        if (import.meta.env?.DEV && !result.ok) console.debug('[voice-confirm]', invalid ?? result.error?.code)
        return this.reply(id, {
          status: result.ok ? 'success' : 'failed',
          message: executionMessage(result.execution) ?? t(result.ok ? 'multimodal.executed' : changed ? 'multimodal.candidateExpired' : 'multimodal.confirmationFailed'),
        })
      }
      if (pending.kind !== 'choose' || action !== 'choose') return this.fail(id, t('multimodal.noCandidate'))
      const choice = pending.choices.find((item) => item.id === candidateId)
      if (!choice) return this.fail(id, t('multimodal.noCandidate'))
      let selected = choice.resolution
      if (choice.ordinal) {
        // Resume omni-ui's original clarification turn, including its action, params and anchor.
        const { resolution } = await api.resolveText('第' + choice.ordinal + '个')
        if (!valid() || resolution.status !== 'resolved' || resolution.provenance?.turnId !== pending.turnId ||
            resolution.actionId !== selected.actionId || resolution.targetId !== selected.targetId ||
            Object.entries(selected.params ?? {}).some(([key, value]) => resolution.params?.[key] !== value)) {
          return this.fail(id, t('multimodal.candidateExpired'))
        }
        selected = resolution
      }
      await this.dispatch(id, selected, api.getSnapshot())
    } catch {
      this.fail(id, t('multimodal.executionFailed'))
    }
  }
}
