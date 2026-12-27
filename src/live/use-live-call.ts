import { useEffect, useRef, useState } from 'react'
import type { VoiceCommandExecutionResult } from '../desktop-types'
import { getInitialLocale } from '../i18n/i18n'
import { LiveAudio } from './audio'
import { LiveAudioUplink } from './audio-uplink'
import type { LiveControl, LiveEvent, LiveFailure, LiveKeyStatus } from './contract'

type Call = {
  id: string
  audio: LiveAudio
  ready: boolean
  muted: boolean
  nextTurn: boolean
  uplink: LiveAudioUplink
  request?: string
  timer?: number
}
type Action<T = LiveControl> = T extends LiveControl ? Omit<T, 'id'> : never
type State = {
  phase: 'idle' | 'connecting' | 'permission' | 'listening'
  playing?: boolean
  muted?: boolean
  compact?: boolean
  input?: string
  output?: string
  error?: LiveFailure
  proposal?: Extract<LiveEvent, { type: 'proposal' }>
  context?: Extract<LiveEvent, { type: 'context' }>
  decision?: VoiceCommandExecutionResult
  executing?: boolean
  notice?: string
}

export function useLiveCall() {
  const current = useRef<Call | undefined>(undefined)
  const [key, setKey] = useState<LiveKeyStatus>()
  const [state, setState] = useState<State>({ phase: 'idle' })
  const patch = (changes: Partial<State>) => setState(previous => ({ ...previous, ...changes }))

  function refresh() {
    const read = window.desktop?.getGeminiLiveKeyStatus
    if (!read) return setKey({ configured: false, error: 'unavailable' })
    void read().then(setKey).catch(() => setKey({ configured: false, error: 'unavailable' }))
  }

  function finish(error?: LiveFailure, notify = true) {
    const call = current.current
    current.current = undefined
    if (call) {
      window.clearTimeout(call.timer)
      call.uplink.close()
      call.audio.close()
      if (notify) void window.desktop?.controlGeminiLive?.({ type: 'stop', id: call.id }).catch(() => {})
    }
    setState({ phase: 'idle', error })
    if (error === 'changed' || error === 'missing') refresh()
  }

  function control(action: Action) {
    const call = current.current
    if (!call) return
    const invoke = window.desktop?.controlGeminiLive
    if (!invoke) return finish('unavailable')
    void invoke({ ...action, id: call.id }).then(ack => {
      if (!ack.ok && current.current === call) finish(ack.error)
    }).catch(() => { if (current.current === call) finish('unavailable') })
  }

  function start(workspace: boolean) {
    if (current.current) return
    const id = crypto.randomUUID()
    try {
      const send = window.desktop?.sendGeminiLiveAudio
      if (!send) return finish('unavailable')
      const uplink = new LiveAudioUplink(pcm => send(id, pcm), error => {
        if (current.current?.id === id) finish(error)
      })
      const audio = new LiveAudio(pcm => {
        const active = current.current
        if (active?.id === id && active.ready && !active.muted) uplink.push(pcm)
      }, playing => {
        if (current.current?.id === id) patch({ playing })
      }, error => { if (current.current?.id === id) finish(error) })
      current.current = { id, audio, ready: false, muted: false, uplink, nextTurn: true }
      setState({ phase: 'connecting' })
      control({ type: 'start', workspace, language: getInitialLocale() })
    } catch { finish('audio') }
  }

  function compact(value: boolean) {
    patch({ compact: value })
    control({ type: 'compact', compact: value })
  }

  function onEvent(event: LiveEvent) {
    const call = current.current
    if (!call || call.id !== event.id) return
    switch (event.type) {
      case 'ready':
        patch({ phase: 'permission' })
        call.timer = window.setTimeout(() => { if (current.current === call) finish('denied') }, 45_000)
        void call.audio.open().then(() => {
          window.clearTimeout(call.timer)
          if (current.current !== call) return
          call.ready = true
          patch({ phase: 'listening' })
        })
        break
      case 'ended': finish(event.error, false); break
      case 'audio': call.audio.play(event.pcm); break
      case 'interrupted': call.audio.interrupt(); break
      case 'turnComplete': call.nextTurn = true; break
      case 'input':
      case 'output': {
        const reset = event.type === 'input' && call.nextTurn
        if (reset) call.nextTurn = false
        setState(prev => ({
          ...prev,
          ...(reset ? { output: '', notice: '' } : {}),
          [event.type]: ((reset ? '' : prev[event.type] ?? '') + event.text).slice(-2000),
        }))
        break
      }
      case 'context': patch({ context: event }); break
      case 'proposal':
        compact(false)
        patch({ proposal: event, notice: '' })
        break
      case 'executing':
        call.request = event.requestId
        patch({ executing: true, proposal: undefined })
        break
      case 'notice': patch({ notice: event.message }); break
      case 'dismiss':
        call.request = undefined
        patch({ executing: false, proposal: undefined, decision: undefined })
        break
    }
  }

  useEffect(() => {
    refresh()
    const unsubscribe = window.desktop?.onGeminiLiveEvent?.(onEvent)
    const result = window.desktop?.onVoiceCommandResult?.(value => {
      if (value.id !== current.current?.request) return
      if (value.status === 'needs_confirmation' || value.status === 'needs_clarification') {
        compact(false)
        patch({ decision: value })
      }
    })
    const leave = () => finish()
    const focus = () => { if (!current.current) refresh() }
    window.addEventListener('focus', focus)
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('pagehide', leave)
      window.removeEventListener('focus', focus)
      unsubscribe?.()
      result?.()
      if (current.current) finish()
    }
  }, [])

  function mute() {
    const call = current.current
    if (!call?.ready) return
    call.muted = !call.muted
    if (call.muted) call.uplink.clear()
    call.audio.mute(call.muted)
    patch({ muted: call.muted })
    control({ type: 'mute', muted: call.muted })
  }

  function type(text: string) {
    const call = current.current
    if (!call?.ready || !text.trim()) return
    call.audio.interrupt()
    call.nextTurn = false
    patch({ input: text.trim(), output: '', notice: '' })
    control({ type: 'text', text: text.trim() })
  }

  async function respond(action: 'cancel' | 'choose' | 'confirm', candidateId?: string) {
    const call = current.current
    if (!state.decision || !call) return
    const { id, step } = state.decision
    patch({ decision: undefined })
    try {
      const ack = await window.desktop?.respondVoiceCommand?.({ id, step, action, candidateId })
      if (!ack?.ok && current.current === call && call.request === id) finish('unavailable')
    } catch { if (current.current === call) finish('unavailable') }
  }

  return { key, state, start, finish, mute, type, compact, respond, control,
    level: () => current.current?.audio.level() ?? 0 }
}
