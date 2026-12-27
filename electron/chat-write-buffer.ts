/** 聊天工作区的单写队列。流式分块立即可见，终态、定时刷新和退出等待同一条写入链。 */
export class ChatWriteBuffer<T extends object> {
  private committed: T | null = null
  private latest: T | null = null
  private staged: T | null = null
  private pending: T | null = null
  private timer?: ReturnType<typeof setTimeout>
  private chain: Promise<void> = Promise.resolve()
  private writes = 0
  private local = false

  constructor(private readonly write: (state: T) => Promise<void>, private readonly delay = 5000) {}

  get active() { return this.pending !== null || this.writes > 0 }
  get hasPending() { return this.pending !== null }
  get hasLocalWrites() { return this.local }
  get current() { return this.latest }

  loaded(state: T | null) {
    if (!this.active) this.committed = this.latest = state
  }

  stage(state: T): T {
    this.local = true
    this.pending = this.staged = this.latest = state
    if (!this.timer) {
      this.timer = setTimeout(() => {
        void this.flush().catch(() => console.warn('[chat-store] 暂存写入失败，保留本轮内容等待下次保存。'))
      }, this.delay)
      this.timer.unref?.()
    }
    return state
  }

  async save(state: T): Promise<T> {
    this.local = true
    this.latest = state
    await this.enqueue(state)
    return state
  }

  async flush(): Promise<void> {
    if (this.pending) return this.enqueue(this.pending)
    await this.chain
  }

  private enqueue(state: T) {
    clearTimeout(this.timer)
    this.timer = undefined
    this.pending = null
    this.writes++
    const staged = this.staged
    // 保留最近一次可见的流式前缀。显式编辑失败不能重放，较新的暂存也不能被旧写入覆盖。
    const next = this.chain.catch(() => undefined).then(async () => {
      try {
        await this.write(state)
        this.committed = state
        if (this.staged === staged) this.staged = null
      } catch (error) {
        if (this.latest === state) {
          this.pending = this.staged
          this.latest = this.staged ?? this.committed
        }
        throw error
      } finally {
        this.writes--
      }
    })
    this.chain = next
    return next
  }
}
