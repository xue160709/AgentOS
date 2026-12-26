import type { OmniDirectoryResult, VoiceCommandExecutionResult, VoiceCommandResponseRequest } from '../src/desktop-types'

// 命令窗一次只能等待一个操作。先登记再转发，避免同步回执、快捷键和窗口重开造成重复投递。
export class VoiceCommandGate {
  private active?: {
    id: string
    step: number
    decision?: VoiceCommandExecutionResult
    withdrawn?: boolean
    intentStarted?: boolean
    intent?: AbortController
    navigation?: { utterance: string; verbatim: boolean }
    navigationPending?: boolean
  }
  private timeout?: ReturnType<typeof setTimeout>
  private readonly seen = new Set<string>()

  constructor(
    private readonly expire: (id: string, waiting: boolean) => void,
    private readonly executionMs = 40_000,
    private readonly decisionMs = 30_000,
  ) {}

  begin(id: string, navigation?: { utterance: string; verbatim: boolean }) {
    if (this.active || this.seen.has(id)) return false
    this.seen.add(id)
    if (this.seen.size > 256) this.seen.delete(this.seen.values().next().value!)
    this.active = { id, step: 0, navigation }
    this.arm()
    return true
  }

  // Resolve once against the original panel request. A renderer cannot provide
  // a replacement transcript, file name or permission to apply corrections.
  async resolveNavigation(id: string, resolve: (utterance: string, verbatim: boolean) => Promise<OmniDirectoryResult>) {
    const active = this.active
    if (!active || active.id !== id || active.step || active.decision || active.intentStarted ||
        active.withdrawn || !active.navigation) return null
    const { utterance, verbatim } = active.navigation
    active.navigation = undefined
    active.navigationPending = true
    try {
      const target = await resolve(utterance, verbatim)
      if (active !== this.active || active.withdrawn || active.step || active.decision || active.intentStarted) return null
      return target
    } finally {
      active.navigationPending = false
    }
  }

  async resolveIntent<T>(id: string, query: (abort: AbortController) => Promise<T>): Promise<T | undefined> {
    const active = this.active
    if (!active || active.id !== id || active.decision || active.intentStarted || active.withdrawn || active.navigationPending) return
    active.intentStarted = true
    const controller = active.intent = new AbortController()
    try {
      const result = await query(controller)
      if (this.active === active && !controller.signal.aborted) return result
    } finally {
      active.intent = undefined
    }
  }

  respond({ id, action, candidateId, step = 0 }: VoiceCommandResponseRequest) {
    const active = this.active
    const decision = active?.decision
    if (!active || !decision || decision.id !== id || active.step !== step || !['confirm', 'choose', 'cancel'].includes(action)) return false
    if (action === 'confirm' && decision.status !== 'needs_confirmation') return false
    if (action === 'choose' && (decision.status !== 'needs_clarification' ||
      !decision.candidates?.some((item) => item.id === candidateId))) return false
    // 选择和批准沿用同一请求号。新一步不再接纳上一步的回执或重复批准。
    active.step++
    active.decision = undefined
    this.arm()
    return true
  }

  receive(result: VoiceCommandExecutionResult) {
    if (!this.active || result.id !== this.active.id || (result.step ?? 0) !== this.active.step || this.active.decision) return false
    if (result.status === 'needs_confirmation' || result.status === 'needs_clarification') {
      // Live may have ended while the main window was preparing its confirmation.
      // Discard the late prompt, but keep accepting genuine execution receipts.
      if (this.active.withdrawn) {
        this.expireCurrent(true)
        return false
      }
      this.active.decision = result
      this.arm()
    } else this.clear()
    return true
  }

  abandonDecision(id?: string) {
    if (id !== undefined) {
      if (this.active?.id !== id) return
      this.active.withdrawn = true
    }
    // A pending query has not dispatched an action. Never claim an in-flight
    // business operation was cancelled just because the window was hidden.
    if (this.active?.decision || this.active?.intent || this.active?.navigationPending) this.expireCurrent(true)
  }

  private arm() {
    clearTimeout(this.timeout)
    this.timeout = setTimeout(() => this.expireCurrent(), this.active?.decision ? this.decisionMs : this.executionMs)
  }

  private expireCurrent(dismissed = false) {
    const active = this.active
    this.clear()
    if (active) this.expire(active.id, dismissed || Boolean(active.decision))
  }

  private clear() {
    this.active?.intent?.abort()
    clearTimeout(this.timeout)
    this.active = undefined
  }
}
