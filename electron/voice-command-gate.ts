import type { VoiceCommandExecutionResult, VoiceCommandResponseRequest } from '../src/desktop-types'

// 命令窗一次只能等待一个操作。先登记再转发，避免同步回执、快捷键和窗口重开造成重复投递。
export class VoiceCommandGate {
  private active?: { id: string; decision?: VoiceCommandExecutionResult }
  private timeout?: ReturnType<typeof setTimeout>
  private readonly seen = new Set<string>()

  constructor(
    private readonly expire: (id: string, waiting: boolean) => void,
    private readonly executionMs = 40_000,
    private readonly decisionMs = 30_000,
  ) {}

  begin(id: string) {
    if (this.active || this.seen.has(id)) return false
    this.seen.add(id)
    if (this.seen.size > 256) this.seen.delete(this.seen.values().next().value!)
    this.active = { id }
    this.arm()
    return true
  }

  respond({ id, action, candidateId }: VoiceCommandResponseRequest) {
    const decision = this.active?.decision
    if (!decision || decision.id !== id || !['confirm', 'choose', 'cancel'].includes(action)) return false
    if (action === 'confirm' && decision.status !== 'needs_confirmation') return false
    if (action === 'choose' && (decision.status !== 'needs_clarification' ||
      !decision.candidates?.some((item) => item.id === candidateId))) return false
    this.active = { id }
    this.arm()
    return true
  }

  receive(result: VoiceCommandExecutionResult) {
    if (!this.active || result.id !== this.active.id || this.active.decision) return false
    if (result.status === 'needs_confirmation' || result.status === 'needs_clarification') {
      this.active.decision = result
      this.arm()
    } else this.clear()
    return true
  }

  abandonDecision() {
    if (this.active?.decision) this.expireCurrent()
  }

  private arm() {
    clearTimeout(this.timeout)
    this.timeout = setTimeout(() => this.expireCurrent(), this.active?.decision ? this.decisionMs : this.executionMs)
  }

  private expireCurrent() {
    const active = this.active
    this.clear()
    if (active) this.expire(active.id, Boolean(active.decision))
  }

  private clear() {
    clearTimeout(this.timeout)
    this.active = undefined
  }
}
