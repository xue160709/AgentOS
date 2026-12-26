import { StrictMode, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { VoiceCommandMode, VoiceCommandResponseAction } from './desktop-types'
import { IconInline } from './icon-inline'
import {
  type VoiceUiState,
  createInitialVoiceUiState,
  isSpeechRecordingStatus,
  reduceSpeechEvent,
  reduceVoiceCommandResult,
  selectVoiceCommandText,
  voiceButtonClassName,
} from './voice-state'
import { voiceDestination } from './voice-actions'
import { useVoiceContext, useVoiceLayout } from './voice-window-hooks'
import { useQuickActions, voiceLabel as label } from './voice-quick-actions'
import './style.css'
import './voice.css'
import { LivePanel, liveLabel } from './live/LivePanel'

const windowEffects = window.desktop?.windowEffects

if (windowEffects?.macVibrancy) {
  document.documentElement.dataset.voiceWindowEffects = 'mac-vibrancy'
} else if (windowEffects?.windowsAcrylic) {
  document.documentElement.dataset.voiceWindowEffects = 'windows-acrylic'
} else {
  document.documentElement.dataset.voiceWindowEffects = 'css-glass'
}

function VoiceCommandWindow() {
  const [state, setState] = useState(createInitialVoiceUiState)
  const [live, setLive] = useState(false)
  const [mode, setMode] = useState<VoiceCommandMode>('auto')

  const recording = isSpeechRecordingStatus(state.status)
  const commandText = selectVoiceCommandText(state)
  const awaitingDecision = state.result?.status === 'needs_confirmation' || state.result?.status === 'needs_clarification'
  const locked = Boolean(state.submittingId) || awaitingDecision
  const activeRequest = useRef<{ id: string; step: number } | null>(null)
  const micBusy = useRef<symbol | null>(null)
  const editedCapture = useRef<string | undefined>(undefined)
  const [modeOpen, setModeOpen] = useState(false)
  const [draftToken, setDraftToken] = useState<string>()
  const context = useVoiceContext()
  const { inputRef, contentRef } = useVoiceLayout(live, state.finalText, locked || recording)
  const modeRef = useRef<HTMLButtonElement>(null)
  const stale = !!commandText && draftToken !== undefined && !state.captureId && draftToken !== context?.token
  const quick = useQuickActions(!live && !locked && !recording && !modeOpen && !stale ? state.finalText : '',
    mode, context?.token, text => { edit(text); inputRef.current?.focus() })
  const canSubmit = !!commandText && !!context && !locked && !recording && !stale && !quick.open && !modeOpen

  function edit(finalText: string) {
    quick.reset()
    setModeOpen(false)
    // 撤销编辑、删空后重打都属于手工输入，仍须核对录音时的上下文。
    if (state.captureId && !state.transcriptSubmitted) editedCapture.current = state.captureId
    // Continuing to type after a background switch is not consent to retarget.
    const original = state.finalText.trim() && !state.captureId ? draftToken : undefined
    setDraftToken(finalText.trim() ? original ?? context?.token ?? '' : undefined)
    setState(current => ({
      ...current, finalText, error: '', permissionHint: '', result: null, transcriptSubmitted: false,
      captureId: current.transcriptSubmitted ? undefined : current.captureId,
    }))
  }

  useEffect(() => {
    if (!modeOpen) return
    const outside = (event: Event) => {
      if (event.target instanceof Element && !event.target.closest('#voice-modes') && !modeRef.current?.contains(event.target)) {
        setModeOpen(false)
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [modeOpen])

  useEffect(() => {
    let currentSnapshot = true
    window.desktop?.getSpeechRecognitionStatus?.()
      .then((snapshot) => {
        if (currentSnapshot) setState((current) => ({ ...current, status: snapshot.status }))
      })
      .catch(() => {
        if (currentSnapshot) setState((current) => ({ ...current, status: 'unsupported', error: label('statusError') }))
      })

    const unsubscribeSpeech = window.desktop?.onSpeechRecognitionEvent?.((event) => {
      currentSnapshot = false
      setState((current) => reduceSpeechEvent(current, event))
    })
    const unsubscribeResult = window.desktop?.onVoiceCommandResult?.((result) => {
      if (result.id === 'voice-window-meta' && result.status === 'success') return
      const pending = activeRequest.current
      if (result.id === pending?.id) {
        if (result.step !== undefined && result.step !== pending.step) return
        activeRequest.current = null
      }
      setState((current) => reduceVoiceCommandResult(current, result))
    })

    return () => {
      currentSnapshot = false
      unsubscribeSpeech?.()
      unsubscribeResult?.()
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.defaultPrevented) return
      if (event.key === 'Escape') {
        event.preventDefault()
        if (event.repeat) return
        if (modeOpen) { setModeOpen(false); inputRef.current?.focus() }
        else if (quick.open) quick.keyDown(event)
        else if (awaitingDecision) void respondToCommand('cancel')
        else if (recording) void cancelRecording()
        else window.close()
        return
      }
      if (event.target === inputRef.current && quick.keyDown(event)) return
      if (modeOpen && event.target instanceof HTMLButtonElement && event.target.closest('#voice-modes') &&
          (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault()
        const choices = Array.from(document.querySelectorAll<HTMLButtonElement>('#voice-modes button'))
        const next = choices.indexOf(event.target) + (event.key === 'ArrowDown' ? 1 : -1)
        choices[(next + choices.length) % choices.length]?.focus()
        return
      }
      if (!live && (event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.repeat) {
        event.preventDefault()
        void submitCommand()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  const toggleRecording = async () => {
    if (locked || activeRequest.current || micBusy.current) return
    setModeOpen(false)
    const invocation = micBusy.current = Symbol('microphone')
    setState((current) => ({ ...current, result: null, error: '', permissionHint: '' }))
    try {
      const result = recording
        ? await window.desktop?.stopSpeechRecognition?.()
        : await window.desktop?.startSpeechRecognition?.({ requiresOnDevice: true, consumer: 'voice-command' })
      if (!result?.ok && micBusy.current === invocation) {
        setState((current) => {
          if (result?.generation !== undefined && current.generation !== undefined && result.generation < current.generation) return current
          return { ...current, status: result?.status ?? 'unsupported', error: result?.message ?? label('unsupported') }
        })
      }
    } catch {
      if (micBusy.current === invocation) setState((current) => ({ ...current, status: 'error', error: label('micError') }))
    } finally {
      if (micBusy.current === invocation) micBusy.current = null
    }
  }

  const cancelRecording = async () => {
    if (locked || activeRequest.current) return
    const release = recording || micBusy.current || (state.captureId && !state.transcriptSubmitted)
    const invocation = micBusy.current = Symbol('cancel')
    try {
      const result = release ? await window.desktop?.cancelSpeechRecognition?.() : undefined
      if (release && !result?.ok) throw new Error()
      if (micBusy.current === invocation) {
        setDraftToken(undefined)
        quick.reset()
        inputRef.current?.focus()
        setState((current) => ({ ...createInitialVoiceUiState(), generation: result?.generation ?? current.generation }))
      }
    } catch {
      if (micBusy.current === invocation) {
        setState((current) => ({ ...current, error: label('stopError') }))
      }
    } finally {
      if (micBusy.current === invocation) micBusy.current = null
    }
  }

  // 先占用请求 ID 再发 IPC。即使执行结果早于 invoke 返回，也不能被“执行中”覆盖。
  const send = async (id: string, step: number, invoke: () => Promise<import('./desktop-types').VoiceCommandSubmitResult> | undefined) => {
    if (activeRequest.current || state.submittingId) return
    // 同一个请求号可能先选候选，再点确认。迟到的旧 invoke 应答不能改写下一步。
    const invocation = { id, step }
    activeRequest.current = invocation
    setState((current) => ({ ...current, submittingId: id, result: null, error: '',
      transcriptSubmitted: Boolean(current.captureId) }))
    let message = label('unknown')
    try {
      const ack = await invoke()
      if (ack?.ok && ack.id === id) return
      if (ack && !ack.ok) message = ack.message
    } catch {
      // IPC 中断不代表命令未生效，不能自动重发。
    }
    if (activeRequest.current === invocation) {
      activeRequest.current = null
      setState((current) => reduceVoiceCommandResult(current, { id, status: 'failed', message }))
    }
  }

  const submitCommand = async () => {
    if (!canSubmit || micBusy.current || !context) return
    const id = crypto.randomUUID()
    await send(id, 0, () => window.desktop?.submitVoiceCommand?.({
      id, utterance: state.captureId ? state.finalText : commandText, mode,
      captureId: state.captureId, contextToken: context.token,
      transcriptEdited: state.captureId && editedCapture.current === state.captureId ? true : undefined,
    }))
  }

  const respondToCommand = async (action: VoiceCommandResponseAction, candidateId?: string) => {
    const id = state.result?.id
    if (!id || !awaitingDecision) return
    const step = state.result?.step ?? 0
    await send(id, step + 1, () => window.desktop?.respondVoiceCommand?.({ id, step, action, candidateId }))
  }

  if (live) return <LivePanel exit={() => setLive(false)} />

  const project = context?.project || label('noProject')
  const thread = context && (context.thread === null ? label('newThread') : context.thread || label('untitled'))
  const route = canSubmit
    ? voiceDestination(mode, commandText) : null
  const destination = route === 'agent_task' ? context?.thread === null ? 'routeTaskNew' : 'routeTask'
    : route === 'answer' ? context?.thread === null ? 'routeNew' : 'routeAnswer'
    : route === 'blocked' ? 'routeBlocked' : 'routeCommand'
  const micLabel = label(recording ? 'stopMic' : 'startMic')
  const shortcut = window.desktop?.platform === 'darwin' ? '⌘↵' : 'Ctrl+Enter'
  const placeholder = mode === 'auto' ? 'placeholder' : mode + 'Placeholder'

  return (
    <main className="voice-window voice-palette" aria-label={label('window')}>
      <div ref={contentRef} className="voice-window__flow">
        <header className="voice-window__header">
          <div className="voice-target" data-testid="voice-target" title={[project, thread].filter(Boolean).join(' / ')}>
            <IconInline name="folder" />
            <span>{project}</span>
            {thread && <><span aria-hidden="true">/</span><strong>{thread}</strong></>}
          </div>
          <button type="button" className="live-btn live-entry" disabled={locked || recording}
            data-testid="voice-window-live" data-mm-label={liveLabel('entry')} title={label('callHelp')}
            onClick={() => {
              if (!micBusy.current && !activeRequest.current) { setModeOpen(false); setLive(true) }
            }}>
            <span aria-hidden="true" className="live-entry__wave"><i /><i /><i /><i /><i /></span>
            {liveLabel('entry')}
          </button>
          <button type="button" className="voice-window__ghost" aria-label={label('close')}
            data-mm-label={label('close')} data-mm-aliases="关闭语音命令窗口|关闭悬浮窗" onClick={() => window.close()}>
            <IconInline name="x" />
          </button>
        </header>

        <form className="chat-composer-wrap voice-window__composer no-drag" onSubmit={event => {
          event.preventDefault()
          void submitCommand()
        }}>
          <div className="chat-composer voice-command-composer">
            <textarea
              ref={inputRef}
              id="voice-command-final"
              className="chat-input"
              data-testid="voice-window-final-input"
              rows={1}
              readOnly={locked || recording}
              value={state.finalText}
              aria-label={label(placeholder)}
              aria-controls={quick.open ? 'voice-action-list' : undefined}
              aria-activedescendant={quick.activeId}
              aria-autocomplete="list"
              placeholder={recording ? '' : label(placeholder)}
              data-mm-label="语音命令输入框"
              data-mm-aliases="命令输入|编辑命令|输入语音命令"
              data-mm-exposure="value"
              onChange={event => edit(event.target.value)}
            />
            {recording && <div className="voice-window__partial" role="status" data-testid="voice-window-partial">
              <span>{label(state.status)}</span>{state.partialText && <strong>{state.partialText}</strong>}
            </div>}
            <div className="composer-footer">
              <div className="composer-actions">
                <button type="button" className={voiceButtonClassName(state.status)}
                  title={recording ? micLabel : label('micHelp')} aria-label={micLabel}
                  disabled={locked || state.status === 'transcribing'} aria-pressed={recording}
                  data-testid="voice-window-start" data-mm-label={micLabel} data-mm-aliases="语音输入|听写命令|录音命令"
                  onClick={() => void toggleRecording()}>
                  <IconInline name={recording ? 'stop' : 'mic'} />{label(recording ? 'stop' : 'dictate')}
                </button>
                {!recording && <button ref={modeRef} type="button" className="composer-mode-button" disabled={locked}
                  aria-expanded={modeOpen} aria-controls={modeOpen ? 'voice-modes' : undefined} title={label('mode')}
                  data-testid="voice-window-mode" data-mm-label={label('mode')} onClick={() => setModeOpen(!modeOpen)}
                  onKeyDown={event => {
                    if (event.key === 'ArrowDown' || (event.key === 'Tab' && !event.shiftKey && modeOpen)) {
                      event.preventDefault()
                      setModeOpen(true)
                      requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('#voice-modes button')?.focus())
                    }
                  }}>
                  {label(mode)}<IconInline name="chevron" />
                </button>}
                {(recording || state.finalText || state.captureId) && !locked && <button type="button" className="voice-clear"
                  title={label(recording ? 'cancelMic' : 'clear')} aria-label={label(recording ? 'cancelMic' : 'clear')}
                  data-testid="voice-clear" data-mm-label={label('clear')} data-mm-aliases="取消语音输入|清除命令"
                  onClick={() => void cancelRecording()}>{label(recording ? 'cancel' : 'clearShort')}</button>}
              </div>
              <div className="composer-actions composer-actions--end">
                {route && <span className="voice-destination" id="voice-destination" data-testid="voice-destination">{label(destination)}</span>}
                {!state.finalText && !locked && !recording && !modeOpen && mode !== 'chat' &&
                  <button type="button" className="voice-discover" data-mm-label={label('quick')} data-testid="voice-discover"
                    title={label('quickHint')} onClick={() => { edit('/'); inputRef.current?.focus() }}>
                    <kbd>/</kbd>{label('quick')}
                  </button>}
                <button type="submit" className="composer-send-button" title={label('submit') + ' · ' + shortcut}
                  aria-label={label('submit')} aria-describedby={route ? 'voice-destination' : undefined}
                  data-testid="voice-window-submit" data-mm-label={label('submit')}
                  data-mm-aliases="执行命令|提交命令|发送命令" disabled={!canSubmit}>
                  <IconInline name="send" />
                </button>
              </div>
            </div>
          </div>
        </form>

        {modeOpen && <div className="voice-window__mode" id="voice-modes" role="group" aria-label={label('mode')}>
          {VOICE_MODES.map(item => <button key={item.mode} type="button" aria-pressed={mode === item.mode}
            data-testid={`voice-window-mode-${item.mode}`} data-mm-label={label(item.mode)} data-mm-aliases={item.aliases}
            onClick={() => {
              setMode(item.mode)
              setModeOpen(false)
              inputRef.current?.focus()
            }}>
            <span>{label(item.mode)}</span><small>{label(item.mode + 'Help')}</small>
            {mode === item.mode && <IconInline name="check" />}
          </button>)}
        </div>}
        {quick.panel}
        {!locked && !recording && !quick.open && !modeOpen && commandText && (!context || stale) &&
          <div role="status" className="voice-window__confirm" data-testid="voice-target-changed">
            <span>{label(context ? 'changed' : 'noTarget')}</span>
            {context && <button type="button" data-mm-label={label('useTarget')}
              onClick={() => {
                setDraftToken(context.token)
                setState(current => ({ ...current, result: null, error: '' }))
                inputRef.current?.focus()
              }}>{label('useTarget')}</button>}
          </div>}
        <VoiceFeedback state={state} awaitingDecision={awaitingDecision} respondToCommand={respondToCommand} />
      </div>
    </main>
  )
}

// All execution routes share the same review and receipt surface. A new
// action supplies a result, never its own approval or submission handler.
function VoiceFeedback({ state, awaitingDecision, respondToCommand }: {
  state: VoiceUiState
  awaitingDecision: boolean
  respondToCommand: (action: VoiceCommandResponseAction, candidateId?: string) => Promise<void>
}) {
  const decisionRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (awaitingDecision) decisionRef.current?.focus({ preventScroll: true })
  }, [awaitingDecision, state.result])

  return <>
    {state.error && <div role="alert" className="voice-window__error">
      {state.error}
      {state.permissionHint && <div data-testid="voice-window-permission-hint">{state.permissionHint}</div>}
    </div>}
    {state.result?.status === 'needs_confirmation' && (
      <div ref={decisionRef} tabIndex={-1} className="voice-window__confirm no-drag" data-testid="voice-window-confirm-card"
        role="dialog" aria-label={label('review')} aria-describedby="voice-review">
        <span id="voice-review">{state.result.message}</span>
        <button type="button" data-mm-label={label('review')} data-mm-aliases="确认|继续执行"
          onClick={() => void respondToCommand('confirm')}>{label('confirm')}</button>
        <button type="button" data-mm-label="取消执行命令" data-mm-aliases="取消|停止执行"
          onClick={() => void respondToCommand('cancel')}>{label('cancel')}</button>
      </div>
    )}
    {state.result?.status === 'needs_clarification' && (
      <div ref={decisionRef} tabIndex={-1} className="voice-window__clarify no-drag" data-testid="voice-window-clarify-list"
        role="group" aria-label={label('choose')}>
        <span>{state.result.message}</span>
        <div role="listbox" aria-label={label('choose')}>
          {state.result.candidates?.map(candidate => (
            <button key={candidate.id} type="button" role="option" data-mm-label={candidate.label}
              data-mm-aliases="选择命令目标|澄清候选" onClick={() => void respondToCommand('choose', candidate.id)}>
              {candidate.label}
            </button>
          ))}
        </div>
        <button type="button" data-mm-label="取消选择" onClick={() => void respondToCommand('cancel')}>{label('cancel')}</button>
      </div>
    )}
    <div role="status" className="voice-window__result" data-testid="voice-window-result">
      {state.submittingId ? label('sending') : awaitingDecision || state.error ? '' : state.result?.message}
      {state.transcriptSubmitted && !awaitingDecision && !state.submittingId && state.finalText &&
        <small>{label('editTranscript')}</small>}
    </div>
  </>
}

const VOICE_MODES: Array<{ mode: VoiceCommandMode; aliases: string }> = [
  { mode: 'auto', aliases: '自动模式|智能判断|命令聊天自动' },
  { mode: 'command', aliases: '命令模式|只执行命令|控制主窗口' },
  { mode: 'chat', aliases: '聊天模式|问问题|发送到对话' },
]

const appRoot = document.querySelector<HTMLDivElement>('#voice-app')
if (!appRoot) throw new Error('Missing #voice-app root element.')

createRoot(appRoot).render(<StrictMode><VoiceCommandWindow /></StrictMode>)
