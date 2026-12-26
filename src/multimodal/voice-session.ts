import { isNegativeOrQuestion } from '@xue160709/omni-ui-core/advanced'
import type { AiBridgeApi, AiBridgeProposal, AiBridgeTurn } from '@xue160709/omni-ui-react/ai-bridge'
import { createAssistantRequest } from './ai-bridge'
import { flushSync } from 'react-dom'
import type {
  CommandEnvelope, InteractionApi, InteractionSnapshot, ResolvedInteraction,
} from '@xue160709/omni-ui-react'
import type { VoiceCommandExecutionResult, VoiceCommandRequestEvent, VoiceCommandResponseRequest } from '../desktop-types'
import type { WorkspaceProject, ThreadMetadata } from '../components/types'
import { agentOsMultimodalConfig } from './config'
import { explicitVoiceSelection, namedThreadCommand } from './voice-selection'
import { classifyVoiceAutoRoute, isComposerQuestion, normalizeVoiceCommand, voiceSafetyBlock } from './voice-routing'
import { mapBridgeReceipt, mapConfirmation, mapSubmitResult, type TranslateFn } from './voice-result'

type Result = Omit<VoiceCommandExecutionResult, 'id'>
export type CommandPreview = { message: string; key: string } | { error: string }
export type VoiceContext = {
  contextToken?: string
  liveBackend?: () => string
  api: InteractionApi
  bridge: AiBridgeApi
  afterResolution: (resolution: ResolvedInteraction) => Promise<boolean>
  t: TranslateFn
  projects: WorkspaceProject[]
  threads: ThreadMetadata[]
  preview: (command: CommandEnvelope) => Promise<CommandPreview>
  submitChat: (text: string) => Promise<boolean>
}
type Option = ResolvedInteraction & { ordinal?: number; proposal?: AiBridgeProposal }
type Choice = { id: string; label: string; resolution: Option }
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
  const index = target?.state?.index
  const position = typeof index === 'number' && index > 0 ? '#' + index : undefined
  if (target?.entity?.type === 'thread') {
    const thread = ctx.threads.find((item) => item.id === id)
    const project = ctx.projects.find((item) => item.id === thread?.projectId)
    return [target.label, project?.name, position].filter(Boolean).join(' · ')
  }
  if (target?.entity?.type === 'project') {
    return [target.label, position].filter(Boolean).join(' · ')
  }
  const { modelName, serverName, skillName } = resolution.params ?? {}
  return [target?.label, position, modelName ?? serverName ?? skillName].filter(Boolean).join(' · ')
}

function scopeOf(snapshot: InteractionSnapshot, targets: (string | undefined)[] = []) {
  const state = snapshot.page?.state
  return JSON.stringify([
    snapshot.page?.id, snapshot.contextEpoch, snapshot.focusRevision, state?.activeViewId, state?.settingsCategory, state?.activeProjectId, state?.activeThreadId, state?.activeTabId,
    targets.map((id) => {
      const target = snapshot.visibleObjects.find((item) => item.id === id)
      return target && [id, target.label, target.entity?.type, target.entity?.id, target.state?.projectId,
        target.state?.archived, target.state?.disabled, target.state?.sensitive, target.state?.running, target.state?.index]
    }),
  ])
}

function allowed(resolution: ResolvedInteraction, snapshot: InteractionSnapshot): boolean {
  const { actionId, targetId, primitiveAction } = resolution
  if (!actionId || !targetId || primitiveAction || resolution.provenance?.source.modelGenerated) return false
  const spec = snapshot.actionSpecs[actionId]
  const target = snapshot.visibleObjects.find((item) => item.id === targetId)
  if (!spec?.voiceCallable || !target?.actions?.includes(actionId)) return false
  const type = spec.attachTo?.entityType
  if (!type) return target.id === snapshot.page?.id
  const key = type === 'thread' ? 'threadId' : type === 'project' ? 'projectId' : 'taskCardId'
  const id = resolution.params?.[key]
  return target.entity?.type === type && (id === undefined || id === target.entity.id)
}

// Electron 的后台文档可能改变 activeElement 而不触发 focusin/out。
// 只在此渲染进程比对对象身份，不读取输入值，避免让旧录音持有已卸载页面。
const focusTokens = new WeakMap<Element, object>()
function localFocus() {
  const element = globalThis.document?.activeElement
  if (!element) return
  let token = focusTokens.get(element)
  if (!token) {
    token = {}
    focusTokens.set(element, token)
  }
  return token
}

type VoiceOrigin = { id: string; revision: number; scope: string; focus?: object }

// The main process serializes voice requests. Keep the chosen turn, its command
// and its anchor together; lastResolution can already belong to another input.
export class VoiceCommandSession {
  private active?: string
  private step = 0
  private recording?: VoiceOrigin
  private liveRecording?: VoiceOrigin & { backend?: string }
  private origin?: VoiceOrigin
  private pending?: Pending
  private resolvingTurn?: string
  private assistant?: AiBridgeTurn

  constructor(private readonly context: () => VoiceContext) {}

  // 录音按钮在另一个窗口。只在本 Provider 内记录和比较版本，不传递界面快照。
  private captureOrigin(id: string): VoiceOrigin | undefined {
    const snapshot = this.context().api.getSnapshot()
    if (this.active || !snapshot.page || snapshot.voiceRevision === undefined) return
    return { id, revision: snapshot.voiceRevision, scope: scopeOf(snapshot), focus: localFocus() }
  }

  capture(id: string) {
    this.recording = this.captureOrigin(id)
    return !!this.recording
  }

  captureLive(id: string) {
    // Hover can reveal controls without a DOM mutation. Record the proposal
    // before taking its snapshot so the preview uses the current visible set.
    // Approval must still match that exact snapshot, even after a later hover.
    if (!this.active) this.context().api.recordEvent({ modality: 'voice', type: 'voice.intent.hypothesized', timestamp: Date.now() })
    const origin = this.captureOrigin(id)
    this.liveRecording = origin && { ...origin, backend: this.context().liveBackend?.() }
    return !!origin
  }

  private matchesOrigin(snapshot: InteractionSnapshot) {
    const origin = this.origin
    return !origin || (origin.revision === snapshot.voiceRevision && origin.focus === localFocus() && origin.scope === scopeOf(snapshot))
  }

  dispose() {
    this.liveRecording = undefined
    this.recording = undefined
    this.origin = undefined
    this.cancelTurn()
    this.active = undefined
  }

  private cancelTurn() {
    const { api } = this.context()
    const turnId = this.pending?.turnId ?? this.resolvingTurn
    if (this.assistant) this.assistant.cancel()
    else if (turnId && api.getTurn(turnId)) api.cancelTurn(turnId, 'Voice request cancelled or expired.')
    this.assistant = undefined
    this.pending = undefined
    this.resolvingTurn = undefined
  }

  private reply(id: string, result: Result) {
    if (this.active !== id) return
    if (result.status !== 'needs_confirmation' && result.status !== 'needs_clarification') {
      this.active = undefined
      this.origin = undefined
      this.assistant = undefined
      this.pending = undefined
      this.resolvingTurn = undefined
    }
    void window.desktop?.sendVoiceCommandResult?.({ id, ...result, step: this.step }).catch(() => { /* Main owns timeout and retry policy. */ })
  }

  private fail(id: string, message: string, status: 'failed' | 'unsupported' = 'failed') {
    if (id !== this.active) return
    this.cancelTurn()
    this.reply(id, { status, message })
  }

  async submit({ id, utterance, mode, captureId, live, contextToken }: VoiceCommandRequestEvent) {
    if (this.active) return
    this.active = id
    this.step = 0
    const { api, t, submitChat } = this.context()
    if (live) {
      const captured = this.liveRecording
      this.liveRecording = undefined
      this.origin = captured
      if (!captureId || !captured || captured.backend !== this.context().liveBackend?.()) {
        return this.fail(id, t('multimodal.voiceOriginExpired'))
      }
    } else {
      this.origin = captureId === undefined ? undefined : this.recording
      this.recording = undefined
    }
    try {
      if (contextToken !== undefined && contextToken !== this.context().contextToken) {
        return this.fail(id, t('multimodal.voiceTargetChanged'))
      }
      // 语音可路由到聊天或任务，这两条路径也必须在首次副作用前核对原工作区。
      if (this.origin?.id !== captureId || !this.matchesOrigin(api.getSnapshot())) {
        return this.fail(id, t('multimodal.voiceOriginExpired'))
      }
      const text = normalizeVoiceCommand(utterance)
      if ((mode === 'command' && isComposerQuestion(text)) || (mode !== 'chat' && !text)) return this.fail(id, t('multimodal.unrecognized'), 'unsupported')
      const block = mode !== 'chat' && voiceSafetyBlock(text)
      if (block) return this.fail(id, t(`multimodal.${block}`), 'unsupported')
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
      if (!this.matchesOrigin(snapshot)) return this.fail(id, t('multimodal.voiceOriginExpired'))
      const { rules } = agentOsMultimodalConfig
      const ruleList = Array.isArray(rules) ? rules : rules?.rules ?? []
      const selection = explicitVoiceSelection(text, snapshot, ruleList, id)
      if (selection?.kind === 'blocked') return this.fail(id, t(`multimodal.${selection.reason}`, { url: '' }), 'unsupported')
      if (selection?.kind === 'choose') return this.ask(id, snapshot, selection.options)
      if (selection?.kind === 'resolved') return await this.dispatch(id, selection.resolution, snapshot)

      const resolving = api.resolveText(text)
      this.resolvingTurn = api.getActiveTurn()?.id
      const { resolution, snapshot: original } = await resolving
      if (this.active !== id) return
      const turnId = resolution.provenance?.turnId
      if (!this.matchesOrigin(api.getSnapshot()) || scopeOf(original) !== scopeOf(api.getSnapshot())) return this.fail(id, t('multimodal.candidateExpired'))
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
        if (resolution.status === 'unsupported' || isNegativeOrQuestion(text) || !window.desktop?.resolveOmniIntent) {
          return this.fail(id, t('multimodal.unrecognized'), 'unsupported')
        }
        // The provider publishes the local resolution before React commits it.
        // A bridge turn begun earlier would mistake that update for another user input.
        if (!await this.context().afterResolution(resolution) || this.active !== id || !this.matchesOrigin(api.getSnapshot()) ||
            scopeOf(original) !== scopeOf(api.getSnapshot())) {
          return this.fail(id, t('multimodal.candidateExpired'))
        }
        if (turnId && resolution.status === 'needs_clarification') {
          api.cancelTurn(turnId, 'No voice-callable local candidate.')
        }
        this.resolvingTurn = undefined
        const named = namedThreadCommand(text, original)
        if (named?.kind === 'ambiguous') return this.fail(id, t('multimodal.ambiguousTarget'), 'unsupported')
        return await this.askAssistant(id, named?.text ?? text, original, named?.id)
      }
      await this.dispatch(id, resolution, original)
    } catch {
      this.fail(id, t('multimodal.executionFailed'))
    }
  }

  private async askAssistant(id: string, text: string, snapshot: InteractionSnapshot, namedTarget?: string) {
    const { api, bridge, t } = this.context()
    const turn = this.assistant = bridge.begin({ text })
    const request = createAssistantRequest(turn.context)
    const response = await window.desktop?.resolveOmniIntent?.({ requestId: id, utterance: request.utterance, prompt: request.prompt })
      .catch(() => undefined)
    if (this.active !== id || this.assistant !== turn) return
    if (!response?.ok) {
      const reason = response?.code === 'provider_unconfigured' ? 'multimodal.intentUnavailable' : 'multimodal.intentFailed'
      return this.fail(id, t(reason), 'unsupported')
    }
    const proposals = request.parse(response.content)
    if (!proposals.length) return this.fail(id, t('multimodal.unrecognized'), 'unsupported')
    if (namedTarget && proposals.some((item) => item.target !== namedTarget)) {
      return this.fail(id, t('multimodal.ambiguousTarget'), 'unsupported')
    }
    const ids = proposals.map(({ target }) => target)
    const current = api.getSnapshot()
    if (!this.matchesOrigin(current) || scopeOf(snapshot, ids) !== scopeOf(current, ids)) {
      return this.fail(id, t('multimodal.candidateExpired'))
    }
    if (proposals.length === 1) return this.propose(id, turn, proposals[0], snapshot)
    // Nothing has been proposed yet. Only a trusted choice can start the next turn.
    turn.cancel()
    this.assistant = undefined
    this.ask(id, snapshot, proposals.map((proposal) => ({
      status: 'needs_clarification', utterance: text, confidence: 1, actionId: proposal.action,
      targetId: proposal.target, params: proposal.params, proposal,
    })))
  }

  private async propose(id: string, turn: AiBridgeTurn, proposal: AiBridgeProposal, snapshot: InteractionSnapshot) {
    const { api, t } = this.context()
    const receipt = await turn.propose(proposal)
    if (this.active !== id || this.assistant !== turn) return
    if (receipt.turnId !== turn.turnId) return this.fail(id, t('multimodal.candidateExpired'))
    if (receipt.status !== 'needs_confirmation') return this.reply(id, mapBridgeReceipt(receipt, t))
    const command = api.getTurn(turn.turnId)?.pendingCommand
    if (!command || command.kind !== 'domain' || command.actionId !== proposal.action || command.targetId !== proposal.target) {
      return this.fail(id, t('multimodal.candidateExpired'))
    }
    await this.stageConfirmation(id, command, snapshot, receipt.expiresAt)
  }

  private ask(id: string, snapshot: InteractionSnapshot, options: Option[], turnId?: string) {
    const ctx = this.context()
    const choices = options.map((resolution, index) => {
      const { actionId, params } = resolution
      const action = params?.pinned === false && (actionId === 'thread.pin' || actionId === 'project.pin')
        ? ctx.t(actionId === 'thread.pin' ? 'multimodal.unpinThread' : 'multimodal.unpinProject')
        : snapshot.actionSpecs[actionId ?? '']?.title
      const label = targetLabel(ctx, snapshot, resolution)
      return { id: id + '-' + index, label: [action, label].filter(Boolean).join(' · '), resolution }
    })
    if (new Set(choices.map((choice) => choice.label)).size !== choices.length) {
      return this.fail(id, ctx.t('multimodal.ambiguousTarget'))
    }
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
    if (resolution.actionId?.startsWith('task-card.') && snapshot.page?.state?.activeViewId !== 'home') {
      return this.fail(id, t('multimodal.taskCardUnavailable'))
    }
    if (!this.matchesOrigin(api.getSnapshot()) || !allowed(resolution, snapshot) || scopeOf(snapshot, targets) !== scopeOf(api.getSnapshot(), targets)) {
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

    await this.stageConfirmation(id, command, snapshot)
  }

  private async stageConfirmation(id: string, command: CommandEnvelope, snapshot: InteractionSnapshot, deadline?: number) {
    const { api, t } = this.context()
    const targets = [command.targetId]
    const expires = Math.min(command.createdAt + 30_000, deadline ?? Infinity)
    const preview = await this.context().preview(command)
    if (id !== this.active) return
    if ('error' in preview) return this.fail(id, preview.error)
    if (Date.now() >= expires || !this.matchesOrigin(api.getSnapshot()) || scopeOf(snapshot, targets) !== scopeOf(api.getSnapshot(), targets)) return this.fail(id, t('multimodal.candidateExpired'))
    this.pending = {
      kind: 'confirm', requestId: id, turnId: command.turnId, command, key: preview.key,
      scope: scopeOf(snapshot, targets), expires,
    }
    this.reply(id, { status: 'needs_confirmation', message: preview.message })
  }

  async respond({ id, action, candidateId, step }: VoiceCommandResponseRequest) {
    if (id !== this.active || (step !== undefined && step !== this.step)) return
    const { api, t } = this.context()
    const pending = this.pending
    if (!pending && action !== 'cancel') return
    this.step++
    if (action === 'cancel') return this.fail(id, t('multimodal.cancelled'))
    if (!pending || pending.requestId !== id) return
    this.pending = undefined
    const ids = pending.kind === 'confirm' ? [pending.command.targetId] : pending.choices.map((item) => item.resolution.targetId)
    const valid = () => this.active === id && Date.now() < pending.expires && this.matchesOrigin(api.getSnapshot()) &&
      pending.scope === scopeOf(api.getSnapshot(), ids) && (!pending.turnId || api.getActiveTurn()?.id === pending.turnId)
    try {
      if (!valid()) return this.fail(id, t('multimodal.candidateExpired'))
      if (pending.kind === 'confirm' && action === 'confirm') {
        const { command } = pending
        const preview = await this.context().preview(command)
        if (!valid() || api.getTurn(command.turnId)?.pendingCommand?.commandId !== command.commandId || 'error' in preview || preview.key !== pending.key) {
          return this.fail(id, t('multimodal.candidateExpired'))
        }
        if (this.assistant) {
          if (this.assistant.turnId !== command.turnId) return this.fail(id, t('multimodal.candidateExpired'))
          const receipt = await this.context().bridge.confirm(command.turnId)
          return this.reply(id, mapBridgeReceipt(receipt, t))
        }
        return this.reply(id, mapConfirmation(await api.confirmTurn(command.turnId), t))
      }
      if (pending.kind !== 'choose' || action !== 'choose') return this.fail(id, t('multimodal.noCandidate'))
      const choice = pending.choices.find((item) => item.id === candidateId)
      if (!choice) return this.fail(id, t('multimodal.noCandidate'))
      let selected = choice.resolution
      if (selected.proposal) {
        const snapshot = api.getSnapshot()
        const target = snapshot.visibleObjects.find((item) => item.id === selected.targetId)
        if (!target?.label) return this.fail(id, t('multimodal.candidateExpired'))
        const turn = this.assistant = this.context().bridge.begin({ text: target.label })
        return await this.propose(id, turn, selected.proposal, snapshot)
      }
      if (selected.ordinal) {
        // Resume omni-ui's original clarification turn, including its action, params and anchor.
        const { resolution } = await api.resolveText('第' + selected.ordinal + '个')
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
