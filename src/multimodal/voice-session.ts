import { hasSetReference, isNegativeOrQuestion, splitReorderDestination } from '@xue160709/omni-ui-core/advanced'
import type { AiBridgeApi, AiBridgeProposal, AiBridgeTurn } from '@xue160709/omni-ui-react/ai-bridge'
import type { WorkspaceBindings } from './workspace-bindings'
import { parseWorkspaceCommand } from './workspace-commands'
import { createAssistantRequest } from './ai-bridge'
import { isManualDestination } from './catalog-routes.mjs'
import { flushSync } from 'react-dom'
import type {
  CommandEnvelope, InteractionApi, InteractionSnapshot, ResolvedInteraction,
} from '@xue160709/omni-ui-react'
import type { VoiceCommandExecutionResult, VoiceCommandRequestEvent, VoiceCommandResponseRequest } from '../desktop-types'
import type { WorkspaceProject, ThreadMetadata } from '../components/types'
import { agentOsMultimodalConfig } from './config'
import { explicitVoiceSelection, namedThreadCommand, type NavigationMatch } from './voice-selection'
import { classifyVoiceAutoRoute, isComposerQuestion, normalizeVoiceCommand, parseVoiceSearch, voiceSafetyBlock } from './voice-routing'
import { mapBridgeReceipt, mapConfirmation, mapSubmitResult, type TranslateFn } from './voice-result'

type Result = Omit<VoiceCommandExecutionResult, 'id'>
export type CommandPreview = { message: string; key: string } | { error: string }
export type VoiceContext = {
  workspace?: WorkspaceBindings
  contextToken?: string
  liveBackend?: () => string
  resolveNavigation?: (text: string, input: {
    requestId: string; utterance: string; recorded: boolean; live: boolean
  }) => Promise<NavigationMatch | { purpose: string } | 'blocked' | undefined>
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
  | { kind: 'confirm'; command: CommandEnvelope; key: string; binding: string }
)

function confirmationBinding(command?: CommandEnvelope) {
  if (command?.kind !== 'domain') return
  return JSON.stringify([command.turnId, command.commandId, command.actionId, command.targetId,
    command.createdAt, command.decisionBinding?.fingerprint, command.params])
}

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
    snapshot.unifiedFocus?.selectedObjectIds, snapshot.unifiedFocus?.semanticFocus?.objectId, snapshot.unifiedFocus?.inputFocus?.objectId,
    targets.map((id) => {
      const target = snapshot.visibleObjects.find((item) => item.id === id)
      return target && [id, target.label, target.entity?.type, target.entity?.id, target.state?.projectId,
        target.state?.archived, target.state?.disabled, target.state?.enabled, target.state?.sensitive, target.state?.running, target.state?.index]
    }),
  ])
}

function allowed(resolution: ResolvedInteraction, snapshot: InteractionSnapshot): boolean {
  const { actionId, targetId, primitiveAction } = resolution
  if (!actionId || !targetId || primitiveAction || resolution.provenance?.source.modelGenerated) return false
  const spec = snapshot.actionSpecs[actionId]
  const target = snapshot.visibleObjects.find((item) => item.id === targetId)
  if (!spec?.voiceCallable || !target?.actions?.includes(actionId) || target.state?.sensitive ||
    target.state?.disabled || target.state?.enabled === false) return false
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

type VoiceOrigin = { workspace?: Set<object>; id: string; revision: number; scope: string; focus?: object; contextToken?: string; backend?: string }

function navigationSubject(text: string) {
  return /^(?:(?:请你?|帮我|我想要?|麻烦你?)[，,\s]*)*(?:打开|切换[到至]?|切到|前往|转到|去|来到|进入|回到|返回[到至]?|退出|带我去|带我到|跳转[到至]|跳到|查看|展开|收起|隐藏|关闭|显示|调出来?|唤起|看看|看一下|看下|(?:open|go to|take me to|switch to|navigate to|show|view|expand|collapse|close|hide|back to|return to|exit|go home)\b)\s*(.*)$/i.exec(text)?.[1]
}

function isNavigationPhrase(text: string) {
  if (navigationSubject(text) === undefined) return false
  return !isNegativeOrQuestion(text) && !parseVoiceSearch(text) &&
    !/[「」『』“”"'‘’/\\:：?？]/u.test(text) && !/\b[\w-]+\.[a-z]{2,}\b/i.test(text)
}

function isUnclearNavigation(text: string) {
  const fragment = navigationSubject(text)
  if (!fragment) return false
  const target = fragment.replace(/\s*(?:的|这个|那个)?(?:页面|窗口|界面|页|面板|page|window|screen)$/iu, '')
  return /^[「『“"'‘].+[」』”"'’]$/u.test(target) || /^([\p{L}\p{N}]{2,32})[\s，,、。]*\1$/iu.test(target)
}

function asksForPurpose(utterance: string, text: string) {
  const suffix = /(?:有什么用|是做什么的|有什么功能|支持哪些范围)[?？。]?$/u
  if (!suffix.test(utterance.trim()) || /[「」『』“”"'‘’：:]/u.test(text)) return false
  const subject = utterance.trim().replace(suffix, '').trim()
  // A scoped lookup is a user query. A question about global search is not.
  if (subject === '全局搜索' || subject === '发送消息') return true
  return !/^(?:输入|发送|提交|在.+(?:里|中)(?:搜|找|查找))/.test(text) && !parseVoiceSearch(text)
}

// The main process serializes voice requests. Keep the chosen turn, its command
// and its anchor together; lastResolution can already belong to another input.
export class VoiceCommandSession {
  private active?: string
  private contextToken?: string
  private step = 0
  private recording?: VoiceOrigin
  private liveRecording?: VoiceOrigin
  private origin?: VoiceOrigin
  private pending?: Pending
  private resolvingTurn?: string
  private assistant?: AiBridgeTurn

  constructor(private readonly context: () => VoiceContext) {}

  // 录音按钮在另一个窗口。只在本 Provider 内记录和比较版本，不传递界面快照。
  private captureOrigin(id: string): VoiceOrigin | undefined {
    if (this.active) return
    const { api } = this.context()
    // Focusing a card can expose controls via CSS with no DOM mutation.
    // Refresh before anchoring both recording sources. A later change must
    // still invalidate the original snapshot, even if the user navigates back.
    api.recordEvent({ modality: 'voice', type: 'voice.intent.hypothesized', timestamp: Date.now() })
    const snapshot = api.getSnapshot()
    if (!snapshot.page || snapshot.voiceRevision === undefined) return
    return { id, workspace: this.context().workspace?.capture(), revision: snapshot.voiceRevision, scope: scopeOf(snapshot), focus: localFocus(), contextToken: this.context().contextToken }
  }

  capture(id: string) {
    this.recording = this.captureOrigin(id)
    return !!this.recording
  }

  captureLive(id: string) {
    const origin = this.captureOrigin(id)
    this.liveRecording = origin && { ...origin, backend: this.context().liveBackend?.() }
    return !!origin
  }

  private matchesOrigin(snapshot: InteractionSnapshot) {
    const origin = this.origin
    return this.contextToken === this.context().contextToken &&
      (!origin || (origin.contextToken === this.contextToken && (!('backend' in origin) || origin.backend === this.context().liveBackend?.()) &&
        origin.revision === snapshot.voiceRevision &&
        origin.focus === localFocus() && origin.scope === scopeOf(snapshot)))
  }

  dispose() {
    this.liveRecording = undefined
    this.recording = undefined
    this.origin = undefined
    this.cancelTurn()
    this.active = undefined
  }

  private cancelTurn() {
    this.context().workspace?.end(this.active)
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
      this.context().workspace?.end(id)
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
    const { api, t, submitChat, resolveNavigation } = this.context()
    this.contextToken = this.context().contextToken
    if (live) {
      const captured = this.liveRecording
      if (!captureId || captured?.id !== captureId) {
        return this.fail(id, t('multimodal.voiceOriginExpired'))
      }
      this.liveRecording = undefined
      this.origin = captured
    } else {
      if (captureId !== undefined && this.recording?.id !== captureId) {
        return this.fail(id, t('multimodal.voiceOriginExpired'))
      }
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
      const purposeQuestion = !live && asksForPurpose(utterance, text)
      if ((mode === 'command' && !purposeQuestion && isComposerQuestion(text)) || (mode !== 'chat' && !text)) return this.fail(id, t('multimodal.unrecognized'), 'unsupported')
      const operation = mode === 'chat' ? undefined : parseWorkspaceCommand(utterance)
      const block = mode !== 'chat' && voiceSafetyBlock(text, operation?.op)
      if (block) return this.fail(id, t(`multimodal.${block}`), 'unsupported')
      // The main process sees the original transcript. A polite suffix,
      // inversion, or punctuation can disappear when auto routing normalizes it.
      // A manual entry must never become a task through that fallback.
      if (mode !== 'chat' && !purposeQuestion && isManualDestination(navigationSubject(text) ?? text)) {
        return this.fail(id, t('multimodal.manualNavigation'), 'unsupported')
      }
      let navigation: NavigationMatch | undefined
      if (!operation && mode !== 'chat' && resolveNavigation && (purposeQuestion || isNavigationPhrase(text))) {
        const snapshot = api.getSnapshot()
        const before = scopeOf(snapshot)
        const match = await resolveNavigation(text, { requestId: id, utterance, recorded: !!captureId && !live, live: !!live })
        if (id !== this.active) return
        const current = api.getSnapshot()
        if (!this.matchesOrigin(current) || snapshot.voiceRevision !== current.voiceRevision || before !== scopeOf(current)) {
          return this.fail(id, t('multimodal.candidateExpired'))
        }
        if (match === 'blocked') return this.fail(id, t('multimodal.unrecognized'), 'unsupported')
        if (purposeQuestion && match !== undefined) {
          if (match && 'purpose' in match && match.purpose) return this.reply(id, { status: 'success', message: match.purpose })
          return this.fail(id, t('multimodal.unrecognized'), 'unsupported')
        }
        if (match && 'purpose' in match) return this.fail(id, t('multimodal.unrecognized'), 'unsupported')
        navigation = match
      }
      if (purposeQuestion && mode === 'command') return this.fail(id, t('multimodal.unrecognized'), 'unsupported')
      const route = operation || navigation ? 'command' : mode === 'auto' ? (purposeQuestion ? 'answer' : classifyVoiceAutoRoute(utterance)) : mode
      if (route !== 'command') {
        if (mode === 'auto' && isUnclearNavigation(text)) return this.fail(id, t('multimodal.unrecognized'), 'unsupported')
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
      if (operation) {
        const resolution = this.context().workspace?.resolve(operation, snapshot, id, this.origin?.workspace)
        if (!resolution) return this.fail(id, t('multimodal.workspaceUnavailable'), 'unsupported')
        return await this.dispatch(id, resolution, snapshot)
      }
      const { rules } = agentOsMultimodalConfig
      const ruleList = Array.isArray(rules) ? rules : rules?.rules ?? []
      const selection = explicitVoiceSelection(text, snapshot, ruleList, id, navigation, this.context())
      if (selection?.kind === 'blocked') return this.fail(id, t(`multimodal.${selection.reason}`, { url: '' }), 'unsupported')
      if (selection?.kind === 'choose') return this.ask(id, snapshot, selection.options)
      if (selection?.kind === 'resolved') return await this.dispatch(id, selection.resolution, snapshot)

      // A named project/thread or a literal search already had its chance above.
      // Never ask a model to reinterpret a quoted fragment or an ASR repetition
      // as a different page when the local resolver did not find a target.
      if (isUnclearNavigation(text)) {
        return this.fail(id, t('multimodal.unrecognized'), 'unsupported')
      }

      // Pinning is our only ordering operation. Higher ranks, malformed
      // positions and questions cannot be translated into a pin by a model.
      const move = splitReorderDestination(text)
      if ((move && move.position !== 1) || isNegativeOrQuestion(text) || hasSetReference(text)) {
        return this.fail(id, t('multimodal.unrecognized'), 'unsupported')
      }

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
        if (resolution.status === 'unsupported' || !window.desktop?.resolveOmniIntent) {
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
        const named = namedThreadCommand(text, original, this.context())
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
    let turn: AiBridgeTurn
    let request: ReturnType<typeof createAssistantRequest>
    try {
      turn = this.assistant = bridge.begin({ text })
      request = createAssistantRequest(turn.context)
    } catch (error) {
      if (error instanceof RangeError) return this.fail(id, t('multimodal.unrecognized'), 'unsupported')
      throw error
    }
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
    if (resolution.actionId === 'settings.leave' && snapshot.page?.state?.activeViewId !== 'settings') {
      return this.fail(id, t('multimodal.navigationUnavailable'), 'unsupported')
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
    const binding = confirmationBinding(command)
    if (!binding || !Number.isFinite(expires) || Date.now() >= expires) return this.fail(id, t('multimodal.candidateExpired'))
    const preview = await this.context().preview(command)
    if (id !== this.active) return
    if ('error' in preview) return this.fail(id, preview.error)
    if (Date.now() >= expires || !this.matchesOrigin(api.getSnapshot()) || scopeOf(snapshot, targets) !== scopeOf(api.getSnapshot(), targets)) return this.fail(id, t('multimodal.candidateExpired'))
    this.pending = {
      kind: 'confirm', requestId: id, turnId: command.turnId, command, key: preview.key, binding,
      scope: scopeOf(snapshot, targets), expires,
    }
    this.reply(id, { status: 'needs_confirmation', message: preview.message })
  }

  async respond({ id, action, candidateId, step }: VoiceCommandResponseRequest) {
    if (id !== this.active || (step ?? (action === 'cancel' ? this.step : 0)) !== this.step) return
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
        const current = () => api.getTurn(pending.command.turnId)?.pendingCommand
        const command = current()
        if (!command || confirmationBinding(command) !== pending.binding) return this.fail(id, t('multimodal.candidateExpired'))
        const preview = await this.context().preview(command)
        if (!valid() || confirmationBinding(current()) !== pending.binding || 'error' in preview || preview.key !== pending.key) {
          return this.fail(id, t('multimodal.candidateExpired'))
        }
        if (this.assistant) {
          if (this.assistant.turnId !== command.turnId) return this.fail(id, t('multimodal.candidateExpired'))
          const receipt = await this.context().bridge.confirm(command.turnId)
          if (receipt.turnId !== command.turnId) return this.fail(id, t('multimodal.candidateExpired'))
          return this.reply(id, mapBridgeReceipt(receipt, t))
        }
        const result = await api.confirmTurn(command.turnId, { confirmedBy: 'gui', expiresAt: pending.expires })
        if (result.turnId !== command.turnId || result.commandId !== command.commandId) {
          return this.fail(id, t('multimodal.checkOutcome'))
        }
        return this.reply(id, mapConfirmation(result, t))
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
