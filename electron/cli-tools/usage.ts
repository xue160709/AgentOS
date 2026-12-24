/** 先登记再异步启动。审批、取消继续走原来的通道，直到进程清理完才允许切换版本。 */
export class CliUsage {
  private readonly generations = new Map<string, number>()
  generation(id: string) {
    return this.generations.get(id) ?? 0
  }

  private readonly active = new Map<string, number>()
  private readonly locks = new Map<string, () => void>()

  locked(id: string) {
    return this.locks.has(id)
  }

  async use<T>(id: string, run: () => Promise<T>): Promise<T> {
    if (this.locked(id)) throw new Error('工具正在安装或更新，请稍后重试。')
    this.active.set(id, (this.active.get(id) ?? 0) + 1)
    try {
      return await run()
    } finally {
      const remaining = (this.active.get(id) ?? 1) - 1
      if (remaining > 0) this.active.set(id, remaining)
      else {
        this.active.delete(id)
        this.locks.get(id)?.()
      }
    }
  }

  async exclusive<T>(id: string, signal: AbortSignal, waiting: () => void, run: () => Promise<T>): Promise<T> {
    if (this.locked(id)) throw new Error('busy')
    let unblock!: () => void
    const idle = new Promise<void>((resolve) => {
      unblock = resolve
    })
    this.locks.set(id, unblock)
    try {
      signal.throwIfAborted()
      if (this.active.has(id)) {
        signal.addEventListener('abort', unblock, { once: true })
        waiting()
        await idle
        signal.throwIfAborted()
      }
      return await run()
    } finally {
      signal.removeEventListener('abort', unblock)
      this.generations.set(id, this.generation(id) + 1)
      this.locks.delete(id)
    }
  }
}

export const cliUsage = new CliUsage()
