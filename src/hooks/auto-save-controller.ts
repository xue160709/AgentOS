export type AutoSaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'invalid' | 'error'

export type AutoSaveState = {
  status: AutoSaveStatus
  message: string | null
  canRetry: boolean
}

export type AutoSaveResult = void | { ok?: boolean; error?: string }

export type SaveNowOptions<T> = {
  /** 一轮连续操作开始前的界面值。后续回滚优先采用已确认写入的快照。 */
  previous?: T
  /** 离散开关等即时操作失败时的 UI 回滚回调 */
  onRollback?: (confirmed: T) => void
  /** 失败时是否展示「重试」按钮；默认当提供 onRollback 时为 false（对齐 Q-002），否则为 true */
  allowRetry?: boolean
}

export type AutoSaveControllerOptions<T> = {
  save: (value: T) => Promise<AutoSaveResult>
  validate?: (value: T) => string | null
  debounceMs?: number
  savedResetMs?: number
  onStateChange?: (state: AutoSaveState) => void
  onError?: (error: string, failedValue: T) => void
  onSuccess?: (savedValue: T, seq: number, isLatest: boolean) => void
}

type QueueEntry<T> = {
  value: T
  seq: number
  onRollback?: (confirmed: T) => void
  allowRetry: boolean
}

export type AutoSaveController<T> = {
  scheduleSave: (value: T) => void
  saveNow: (value: T, options?: SaveNowOptions<T>) => Promise<void>
  flush: () => Promise<void>
  retry: () => Promise<void>
  reset: () => void
  dispose: (options?: { flushOnDispose?: boolean }) => void
  getState: () => AutoSaveState
  getLatestSeq: () => number
  hasPendingWork: () => boolean
}

const DEFAULT_DEBOUNCE_MS = 600
const DEFAULT_SAVED_RESET_MS = 2000

// A voice navigation can blur inputs and flush an entire page before React
// commits the next status indicator. Only track opaque, window-local markers.
const unsettled = new Map<symbol, AutoSaveStatus>()
export function hasUnsettledAutoSave(includeErrors = true): boolean {
  for (const status of unsettled.values()) {
    if (includeErrors || status === 'pending' || status === 'saving') return true
  }
  return false
}

function normalizeErrorText(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim()
  if (typeof error === 'string' && error.trim()) return error.trim()
  return 'Save failed'
}

/**
 * 共享串行自动保存控制器（DI-SAVE-01/02/03/04/06）：
 * - 同一时间最多只有 1 个在途写入；期间的新变更合并覆盖 pending 槽，只写最新快照。
 * - 不合法中间态经 validate 拦截，不触发持久化，进入 invalid 状态。
 * - 在途写入失败时若已有更新快照排队，自动续写最新快照（Q-003）；否则进入 error 状态（离散开关执行回滚且不展示重试按钮，对齐 Q-002）。
 */
export function createAutoSaveController<T>(
  options: AutoSaveControllerOptions<T>,
): AutoSaveController<T> {
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS
  const savedResetMs = options.savedResetMs ?? DEFAULT_SAVED_RESET_MS

  let state: AutoSaveState = { status: 'idle', message: null, canRetry: false }
  let latestSeq = 0
  let debouncedEntry: QueueEntry<T> | null = null
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let savedResetTimer: ReturnType<typeof setTimeout> | null = null
  let queuedEntry: QueueEntry<T> | null = null
  let lastFailedEntry: QueueEntry<T> | null = null
  let inFlightPromise: Promise<void> | null = null
  let disposed = false
  const marker = Symbol()
  let baseline: { value: T } | null = null

  const clearDebounceTimer = () => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
  }

  const clearSavedResetTimer = () => {
    if (savedResetTimer !== null) {
      clearTimeout(savedResetTimer)
      savedResetTimer = null
    }
  }

  const setState = (next: AutoSaveState) => {
    if (
      state.status === next.status
      && state.message === next.message
      && state.canRetry === next.canRetry
    ) {
      return
    }
    state = next
    if (!disposed) {
      if (next.status === 'pending' || next.status === 'saving' || next.status === 'invalid' || next.canRetry) {
        unsettled.set(marker, next.status)
      } else {
        unsettled.delete(marker)
      }
      options.onStateChange?.(next)
    }
  }

  const scheduleSavedReset = () => {
    clearSavedResetTimer()
    if (disposed || savedResetMs <= 0) return
    savedResetTimer = setTimeout(() => {
      savedResetTimer = null
      if (!disposed && state.status === 'saved') {
        setState({ status: 'idle', message: null, canRetry: false })
      }
    }, savedResetMs)
  }

  const drain = (): Promise<void> => {
    if (inFlightPromise) return inFlightPromise
    if (!queuedEntry) return Promise.resolve()

    const run = (async () => {
      while (queuedEntry) {
        const current = queuedEntry
        queuedEntry = null

        const validationError = options.validate?.(current.value) ?? null
        if (validationError) {
          clearSavedResetTimer()
          setState({ status: 'invalid', message: validationError, canRetry: false })
          continue
        }

        clearSavedResetTimer()
        setState({ status: 'saving', message: null, canRetry: false })

        let failedMessage: string | null = null
        try {
          const result = await options.save(current.value)
          if (result && typeof result === 'object' && result.ok === false) {
            failedMessage = result.error?.trim() || 'Save failed'
          }
        } catch (error) {
          failedMessage = normalizeErrorText(error)
        }

        // 旧请求仍可更新落盘基线，但不得改写新草稿、校验提示或重试入口。
        const isLatest = current.seq === latestSeq
        if (failedMessage === null) {
          baseline = { value: current.value }
          lastFailedEntry = null
          if (!disposed) options.onSuccess?.(current.value, current.seq, isLatest)
        }
        if (!isLatest) {
          if (debouncedEntry) setState({ status: 'pending', message: null, canRetry: false })
          continue
        }
        if (failedMessage !== null) {
          if (!disposed) current.onRollback?.(baseline ? baseline.value : current.value)
          lastFailedEntry = current.allowRetry ? current : null
          setState({ status: 'error', message: failedMessage, canRetry: current.allowRetry })
          if (!disposed) options.onError?.(failedMessage, current.value)
          continue
        }
        setState({ status: 'saved', message: null, canRetry: false })
        scheduleSavedReset()
      }
    })().finally(() => {
      inFlightPromise = null
      if (queuedEntry) {
        void drain()
      }
    })

    inFlightPromise = run
    return run
  }

  const scheduleSave = (value: T) => {
    clearDebounceTimer()
    clearSavedResetTimer()
    latestSeq += 1
    const seq = latestSeq

    const validationError = options.validate?.(value) ?? null
    if (validationError) {
      debouncedEntry = null
      queuedEntry = null
      setState({ status: 'invalid', message: validationError, canRetry: false })
      return
    }

    // 计时已到但还未写入的旧版本也被本次输入取代。
    queuedEntry = null
    debouncedEntry = { value, seq, allowRetry: true }
    if (!inFlightPromise) {
      setState({ status: 'pending', message: null, canRetry: false })
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      if (!debouncedEntry) return
      queuedEntry = debouncedEntry
      debouncedEntry = null
      void drain()
    }, debounceMs)
  }

  const saveNow = (value: T, saveOptions?: SaveNowOptions<T>): Promise<void> => {
    clearDebounceTimer()
    clearSavedResetTimer()
    debouncedEntry = null
    latestSeq += 1
    const seq = latestSeq

    const validationError = options.validate?.(value) ?? null
    if (validationError) {
      queuedEntry = null
      setState({ status: 'invalid', message: validationError, canRetry: false })
      return Promise.resolve()
    }

    if (saveOptions && 'previous' in saveOptions && (!baseline || (!inFlightPromise && state.status !== 'error'))) {
      baseline = { value: saveOptions.previous as T }
    }
    const allowRetry = saveOptions?.allowRetry ?? !saveOptions?.onRollback
    queuedEntry = {
      value,
      seq,
      onRollback: saveOptions?.onRollback,
      allowRetry,
    }
    return drain()
  }

  const flush = (): Promise<void> => {
    clearDebounceTimer()
    if (debouncedEntry) {
      queuedEntry = debouncedEntry
      debouncedEntry = null
    }
    if (queuedEntry) {
      return drain()
    }
    return inFlightPromise ?? Promise.resolve()
  }

  const retry = (): Promise<void> => {
    if (state.status !== 'error' || !state.canRetry || !lastFailedEntry) {
      return Promise.resolve()
    }
    const entry = lastFailedEntry
    latestSeq += 1
    queuedEntry = { ...entry, seq: latestSeq }
    return drain()
  }

  const reset = () => {
    latestSeq += 1
    baseline = null
    clearDebounceTimer()
    clearSavedResetTimer()
    debouncedEntry = null
    queuedEntry = null
    lastFailedEntry = null
    setState({ status: 'idle', message: null, canRetry: false })
  }

  const dispose = (disposeOptions?: { flushOnDispose?: boolean }) => {
    unsettled.delete(marker)
    const shouldFlush = disposeOptions?.flushOnDispose !== false
    clearSavedResetTimer()
    if (shouldFlush && (debouncedEntry || queuedEntry)) {
      // 卸载前先将待落盘防抖任务推进持久化通道，再标记 disposed 阻断后续 UI 状态回调
      clearDebounceTimer()
      if (debouncedEntry) {
        queuedEntry = debouncedEntry
        debouncedEntry = null
      }
      disposed = true
      if (queuedEntry) {
        void drain()
      }
      return
    }
    clearDebounceTimer()
    debouncedEntry = null
    queuedEntry = null
    disposed = true
  }

  return {
    scheduleSave,
    saveNow,
    flush,
    retry,
    reset,
    dispose,
    getState: () => state,
    getLatestSeq: () => latestSeq,
    hasPendingWork: () => debouncedEntry !== null || queuedEntry !== null || inFlightPromise !== null,
  }
}
