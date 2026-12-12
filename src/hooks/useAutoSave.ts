import { useCallback, useEffect, useRef, useState } from 'react'
import {
  createAutoSaveController,
  type AutoSaveController,
  type AutoSaveResult,
  type AutoSaveState,
  type AutoSaveStatus,
  type SaveNowOptions,
} from './auto-save-controller'

export type { AutoSaveResult, AutoSaveState, AutoSaveStatus, SaveNowOptions }
export { createAutoSaveController }

export type UseAutoSaveOptions<T> = {
  save: (value: T) => Promise<AutoSaveResult>
  validate?: (value: T) => string | null
  debounceMs?: number
  savedResetMs?: number
  onError?: (error: string, failedValue: T) => void
  onSuccess?: (savedValue: T, seq: number, isLatest: boolean) => void
  /** 是否在组件卸载时自动 flush 待保存防抖任务，默认 true */
  flushOnUnmount?: boolean
  /** 是否在窗口失焦/隐藏/即将关闭时自动 flush，默认 true */
  flushOnWindowLeave?: boolean
}

export type UseAutoSaveReturn<T> = AutoSaveState & {
  isSaving: boolean
  scheduleSave: (value: T) => void
  saveNow: (value: T, options?: SaveNowOptions<T>) => Promise<void>
  flush: () => Promise<void>
  retry: () => Promise<void>
  reset: () => void
  hasPendingWork: () => boolean
  getState: () => AutoSaveState
}

export function useAutoSave<T>(options: UseAutoSaveOptions<T>): UseAutoSaveReturn<T> {
  const optionsRef = useRef(options)
  optionsRef.current = options

  const [state, setState] = useState<AutoSaveState>({
    status: 'idle',
    message: null,
    canRetry: false,
  })

  const controllerRef = useRef<AutoSaveController<T> | null>(null)
  useEffect(() => {
    // StrictMode 会重放 setup/cleanup，每次订阅拥有独立的控制器。
    const controller = createAutoSaveController<T>({
      save: (value) => optionsRef.current.save(value),
      validate: (value) => optionsRef.current.validate?.(value) ?? null,
      debounceMs: options.debounceMs,
      savedResetMs: options.savedResetMs,
      onStateChange: (next) => setState(next),
      onError: (error, failedValue) => optionsRef.current.onError?.(error, failedValue),
      onSuccess: (savedValue, seq, isLatest) => optionsRef.current.onSuccess?.(savedValue, seq, isLatest),
    })
    controllerRef.current = controller

    const flushOnLeave = optionsRef.current.flushOnWindowLeave !== false
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void controller.flush()
      }
    }
    const handleBeforeUnload = () => {
      void controller.flush()
    }
    const handleWindowBlur = () => {
      void controller.flush()
    }

    if (flushOnLeave && typeof window !== 'undefined' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange)
      window.addEventListener('beforeunload', handleBeforeUnload)
      window.addEventListener('blur', handleWindowBlur)
    }

    return () => {
      if (flushOnLeave && typeof window !== 'undefined' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange)
        window.removeEventListener('beforeunload', handleBeforeUnload)
        window.removeEventListener('blur', handleWindowBlur)
      }
      controllerRef.current = null
      controller.dispose({ flushOnDispose: optionsRef.current.flushOnUnmount !== false })
    }
  }, [])

  const scheduleSave = useCallback((value: T) => {
    controllerRef.current?.scheduleSave(value)
  }, [])

  const saveNow = useCallback((value: T, saveOptions?: SaveNowOptions<T>) => {
    return controllerRef.current?.saveNow(value, saveOptions) ?? Promise.resolve()
  }, [])

  const flush = useCallback(() => {
    return controllerRef.current?.flush() ?? Promise.resolve()
  }, [])

  const retry = useCallback(() => {
    return controllerRef.current?.retry() ?? Promise.resolve()
  }, [])

  const reset = useCallback(() => {
    controllerRef.current?.reset()
  }, [])

  const getState = useCallback((): AutoSaveState => {
    return controllerRef.current?.getState() ?? { status: 'idle', message: null, canRetry: false }
  }, [])

  const hasPendingWork = useCallback(() => {
    return controllerRef.current?.hasPendingWork() ?? false
  }, [])

  return {
    status: state.status,
    message: state.message,
    canRetry: state.canRetry,
    isSaving: state.status === 'saving',
    scheduleSave,
    saveNow,
    flush,
    retry,
    reset,
    hasPendingWork,
    getState,
  }
}
