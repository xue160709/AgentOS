import { StrictMode, useEffect, useRef, useState, type FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import type { VoiceCommandMode } from './desktop-types'
import { IconInline } from './icon-inline'
import {
  composerStatusLabel,
  createInitialVoiceUiState,
  isSpeechRecordingStatus,
  reduceSpeechEvent,
  reduceVoiceCommandResult,
  selectVoiceCommandText,
  statusLabel,
  voiceButtonClassName,
} from './voice-state'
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
  const resultRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (state.result || state.error) resultRef.current?.scrollIntoView({ block: 'nearest' })
  }, [state.result, state.error])

  useEffect(() => {
    let currentSnapshot = true
    window.desktop?.getSpeechRecognitionStatus?.()
      .then((snapshot) => {
        if (currentSnapshot) setState((current) => ({ ...current, status: snapshot.status }))
      })
      .catch(() => {
        if (currentSnapshot) setState((current) => ({ ...current, status: 'unsupported', error: '无法读取语音状态。' }))
      })

    const unsubscribeSpeech = window.desktop?.onSpeechRecognitionEvent?.((event) => {
      currentSnapshot = false
      setState((current) => reduceSpeechEvent(current, event))
    })
    const unsubscribeResult = window.desktop?.onVoiceCommandResult?.((result) => {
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
      if (event.key === 'Escape') window.close()
      if (!live && (event.metaKey || event.ctrlKey) && event.key === 'Enter' && !event.repeat && !event.isComposing) {
        event.preventDefault()
        void submitCommand()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  })

  const toggleRecording = async () => {
    if (locked || activeRequest.current || micBusy.current) return
    const invocation = micBusy.current = Symbol('microphone')
    setState((current) => ({ ...current, result: null, error: '', permissionHint: '' }))
    try {
      const result = recording
        ? await window.desktop?.stopSpeechRecognition?.()
        : await window.desktop?.startSpeechRecognition?.({ requiresOnDevice: true, consumer: 'voice-command' })
      if (!result?.ok && micBusy.current === invocation) {
        setState((current) => {
          if (result?.generation !== undefined && current.generation !== undefined && result.generation < current.generation) return current
          return { ...current, status: result?.status ?? 'unsupported', error: result?.message ?? '当前环境不支持语音命令。' }
        })
      }
    } catch {
      if (micBusy.current === invocation) setState((current) => ({ ...current, status: 'error', error: '无法连接语音识别助手，请重试。' }))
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
        setState((current) => ({ ...createInitialVoiceUiState(), generation: result?.generation ?? current.generation }))
      }
    } catch {
      if (micBusy.current === invocation) {
        setState((current) => ({ ...current, error: '未能确认录音已停止，请检查麦克风状态。' }))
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
    let message = '未收到主窗口回复，请核对操作结果。'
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
    if (locked || micBusy.current || recording || !commandText) return
    const id = crypto.randomUUID()
    await send(id, 0, () => window.desktop?.submitVoiceCommand?.({ id, utterance: commandText, mode, captureId: state.captureId }))
  }

  const respondToCommand = async (action: 'confirm' | 'cancel' | 'choose', candidateId?: string) => {
    const id = state.result?.id
    if (!id || !awaitingDecision) return
    const step = state.result?.step ?? 0
    await send(id, step + 1, () => window.desktop?.respondVoiceCommand?.({ id, step, action, candidateId }))
  }

  if (live) return <LivePanel exit={() => setLive(false)} />

  return (
    <main className="voice-window">
      <header className="voice-window__header">
        <div>
          <span className="voice-window__eyebrow">AgentOS</span>
          <h1>命令窗口</h1>
        </div>
        <button type="button" className="live-btn live-entry" disabled={locked || recording}
          data-testid="voice-window-live" data-mm-label={liveLabel('entry')} title="Gemini Live"
          onClick={() => { if (!micBusy.current && !activeRequest.current) setLive(true) }}>
          <span aria-hidden="true" className="live-entry__wave"><i /><i /><i /><i /><i /></span>
          {liveLabel('entry')}
        </button>
        <button
          type="button"
          className="voice-window__ghost"
          aria-label="关闭语音命令窗口"
          data-mm-label="关闭语音命令窗口"
          data-mm-aliases="关闭命令窗口|关闭悬浮窗"
          onClick={() => window.close()}
        >
          ×
        </button>
      </header>

      <p className="voice-window__status" role="status">
        {awaitingDecision ? state.result?.status === 'needs_confirmation' ? '请核对操作和目标' : '请选择一个目标' : statusLabel(state.status, state.submittingId)}
      </p>

      <div className="voice-window__mode no-drag" role="group" aria-label="选择命令窗口模式" data-testid="voice-window-mode">
        {VOICE_MODES.map((item) => (
          <button
            key={item.mode}
            type="button"
            className={mode === item.mode ? 'is-active' : ''}
            aria-pressed={mode === item.mode}
            title={item.title}
            data-testid={`voice-window-mode-${item.mode}`}
            data-mm-label={item.label}
            data-mm-aliases={item.aliases}
            disabled={locked || recording}
            onClick={() => setMode(item.mode)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <form className="chat-composer-wrap voice-window__composer no-drag" onSubmit={(event) => handleSubmit(event, submitCommand)}>
        <div className="chat-composer voice-command-composer">
          <textarea
            id="voice-command-final"
            className="chat-input"
            data-testid="voice-window-final-input"
            rows={1}
            readOnly={locked || recording}
            value={state.finalText}
            placeholder="例如：打开 Google 页面，新建对话"
            data-mm-label="语音命令输入框"
            data-mm-aliases="命令输入|编辑命令|输入语音命令"
            data-mm-exposure="value"
            onChange={(event) => {
              const finalText = event.target.value
              setState((current) => ({
                ...current, finalText, error: '', result: null, transcriptSubmitted: false,
                captureId: current.transcriptSubmitted || !finalText.trim() ? undefined : current.captureId,
              }))
            }}
          />
          <div className="voice-window__partial" data-testid="voice-window-partial">
            {state.partialText || '等待语音输入'}
          </div>
          <div className="composer-footer">
            <div className="composer-actions">
              <button
                type="button"
                className={voiceButtonClassName(state.status)}
                title={recording ? '停止语音输入' : '开始语音输入'}
                aria-label={recording ? '停止语音输入' : '开始语音输入'}
                disabled={locked || state.status === 'transcribing'}
                aria-pressed={recording}
                data-testid="voice-window-start"
                data-mm-label={recording ? '停止语音输入' : '开始语音输入'}
                data-mm-aliases="语音输入|听写命令|录音命令"
                onClick={() => void toggleRecording()}
              >
                <IconInline name="mic" />
              </button>
              <button
                type="button"
                className="composer-icon-button"
                disabled={locked}
                title="清空命令"
                aria-label="清空命令"
                data-mm-label="清空命令"
                data-mm-aliases="取消语音输入|清除命令"
                onClick={() => void cancelRecording()}
              >
                <IconInline name="x" />
              </button>
            </div>
            <div className="composer-actions composer-actions--end">
              <span className="voice-window__composer-status">{composerStatusLabel(state.status, state.submittingId)}</span>
              <button
                type="submit"
                className="composer-send-button"
                title="执行命令"
                aria-label="执行命令"
                data-testid="voice-window-submit"
                data-mm-label="执行命令"
                data-mm-aliases="提交命令|发送命令"
                disabled={!commandText || locked || recording}
              >
                <IconInline name={state.submittingId ? 'stop' : 'send'} />
              </button>
            </div>
          </div>
        </div>
      </form>

      {state.permissionHint ? (
        <div className="voice-window__hint" data-testid="voice-window-permission-hint">
          {state.permissionHint}
        </div>
      ) : null}

      {state.error ? <div role="alert" className="voice-window__error">{state.error}</div> : null}
      {state.result?.status === 'needs_confirmation' ? (
        <div className="voice-window__confirm no-drag" data-testid="voice-window-confirm-card" role="dialog" aria-label="确认执行命令">
          <span>{state.result.message}</span>
          <button type="button" data-mm-label="确认执行命令" data-mm-aliases="确认|继续执行" onClick={() => void respondToCommand('confirm')}>确认</button>
          <button type="button" data-mm-label="取消执行命令" data-mm-aliases="取消|停止执行" onClick={() => void respondToCommand('cancel')}>取消</button>
        </div>
      ) : null}

      {state.result?.status === 'needs_clarification' && state.result.candidates?.length ? (
        <div className="voice-window__clarify no-drag" data-testid="voice-window-clarify-list" role="listbox" aria-label="选择命令目标">
          {state.result.candidates.map((candidate) => (
            <button
              key={candidate.id}
              type="button"
              role="option"
              data-mm-label={candidate.label}
              data-mm-aliases="选择命令目标|澄清候选"
              onClick={() => void respondToCommand('choose', candidate.id)}
            >
              {candidate.label}
            </button>
          ))}
          <button type="button" data-mm-label="取消选择" onClick={() => void respondToCommand('cancel')}>取消</button>
        </div>
      ) : null}

      <div ref={resultRef} role="status" className="voice-window__result" data-testid="voice-window-result">
        {state.submittingId ? '正在等待主窗口响应…' : awaitingDecision || state.error ? '' : state.result?.message}
      </div>
    </main>
  )
}

function handleSubmit(event: FormEvent<HTMLFormElement>, submitCommand: () => Promise<void>) {
  event.preventDefault()
  void submitCommand()
}

const VOICE_MODES: Array<{ mode: VoiceCommandMode; label: string; title: string; aliases: string }> = [
  {
    mode: 'auto',
    label: '自动',
    title: '自动判断命令、系统任务或聊天问题',
    aliases: '自动模式|智能判断|命令聊天自动',
  },
  {
    mode: 'command',
    label: '命令',
    title: '强制按 AgentOS 命令解析',
    aliases: '命令模式|只执行命令|控制主窗口',
  },
  {
    mode: 'chat',
    label: '聊天',
    title: '直接发送到当前对话',
    aliases: '聊天模式|问问题|发送到对话',
  },
]

const appRoot = document.querySelector<HTMLDivElement>('#voice-app')
if (!appRoot) throw new Error('Missing #voice-app root element.')

createRoot(appRoot).render(
  <StrictMode>
    <VoiceCommandWindow />
  </StrictMode>,
)
