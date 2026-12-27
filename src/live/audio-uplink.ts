// 每帧 40ms。桌面 IPC 的回执可能成批到达，不能把短暂积压当成网络断开。
// 最多 12 个在途请求，另存不超过 1 秒的帧。恢复时保持原顺序，不重发已投递的帧。
const maxInFlight = 12
const maxQueued = 25
const maxAgeMs = 1000

type LocalFailure = 'audioBacklog' | 'unavailable'

export class LiveAudioUplink {
  private pending = 0
  private closed = false
  private queue: { pcm: ArrayBuffer; queuedAt: number }[] = []

  constructor(
    private readonly send: (pcm: ArrayBuffer) => Promise<void>,
    private readonly fail: (reason: LocalFailure) => void,
  ) {}

  push(pcm: ArrayBuffer) {
    if (this.closed) return
    if (this.pending < maxInFlight) return void this.submit(pcm)
    if (this.queue.length >= maxQueued) return this.stop('audioBacklog')
    this.queue.push({ pcm, queuedAt: performance.now() })
  }

  // 静音时丢弃尚未投递的音频，解除静音后只接收新帧。
  clear() { this.queue.length = 0 }

  close() {
    this.closed = true
    this.clear()
  }

  private stop(reason: LocalFailure) {
    if (this.closed) return
    this.close()
    this.fail(reason)
  }

  private async submit(pcm: ArrayBuffer) {
    this.pending++
    try {
      await this.send(pcm)
    } catch {
      return this.stop('unavailable')
    } finally {
      this.pending--
    }
    const next = this.queue.shift()
    if (!next || this.closed) return
    if (performance.now() - next.queuedAt > maxAgeMs) return this.stop('audioBacklog')
    void this.submit(next.pcm)
  }
}
