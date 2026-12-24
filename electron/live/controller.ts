import type { LiveAck, LiveControl, LiveEvent, LiveFailure, LiveRequest, LiveUpdate, LiveWorkspace } from '../../src/live/contract'
import type { VoiceCommandExecutionResult, VoiceCommandRequestEvent } from '../../src/desktop-types'
import { LiveKeyStore } from './key-store'
import { LiveTransport, openLiveSocket } from './transport'
import { LiveTools } from './tools'

type Host = {
  busy: () => boolean
  emit: (event: LiveEvent) => void
  inspect: (request: LiveRequest) => void
  submit: (request: VoiceCommandRequestEvent) => boolean
  abandon: (requestId: string) => void
  resize: (compact: boolean) => void
}

const ok = { ok: true } as const
const unavailable = { ok: false, error: 'unavailable' } as const

export class LiveController {
  private current?: { id: string; wire: LiveTransport; tools: LiveTools; muted: boolean }
  constructor(readonly keys: LiveKeyStore, private host: Host, private connect = openLiveSocket) {}
  get active() { return !!this.current }

  private begin(control: Extract<LiveControl, { type: 'start' }>): LiveAck {
    if (this.current || this.host.busy()) return { ok: false, error: 'busy' }
    let key: string | undefined
    try { key = this.keys.read() } catch { return { ok: false, error: 'storage' } }
    if (!key) return { ok: false, error: 'missing' }
    const { id } = control
    const workspace = control.workspace === true
    const update = (event: LiveUpdate) => {
      if (this.current?.tools === tools) this.host.emit({ id, ...event })
    }
    const tools = new LiveTools({
      inspect: this.host.inspect, submit: this.host.submit, abandon: this.host.abandon, update,
      reply: (call, response) => wire.reply(call, response),
      completed: (phase) => wire.text('[AgentOS local status: ' + phase + '. Briefly tell the user the task status. No result text has been shared.]'),
    }, workspace)
    let wire: LiveTransport
    try {
      wire = new LiveTransport(this.connect(key), {
        update: event => {
          update(event)
          if (event.type === 'ready' && this.current?.tools === tools) tools.start()
        },
        fail: error => { if (this.current?.tools === tools) this.stop(error) },
        tool: call => tools.call(call),
        cancel: ids => tools.cancel(ids),
      }, workspace, control.language === 'en' ? 'en' : 'zh')
    } catch { return { ok: false, error: 'network' } }
    this.current = { id, wire, tools, muted: false }
    return ok
  }

  control(input: LiveControl): LiveAck {
    if (!input || typeof input.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(input.id)) return unavailable
    if (input.type === 'start') return this.begin(input)
    const call = this.current
    if (!call || call.id !== input.id) return unavailable
    if (input.type === 'stop') this.stop()
    else if (!call.wire.ready) return unavailable
    else if (input.type === 'mute' && typeof input.muted === 'boolean') {
      if (input.muted && !call.muted) call.wire.mute()
      call.muted = input.muted
    } else if (input.type === 'text' && typeof input.text === 'string' && input.text.trim() && input.text.length <= 4096) {
      call.wire.text(input.text.trim())
    } else if (input.type === 'decision' && typeof input.approve === 'boolean') {
      call.tools.decide(input.token, input.approve)
    } else if (input.type === 'compact' && typeof input.compact === 'boolean') this.host.resize(input.compact)
    else return unavailable
    return ok
  }

  audio(id: string, pcm: ArrayBuffer) {
    const call = this.current
    if (!call || call.id !== id || !call.wire.ready || call.muted) return
    if (pcm instanceof ArrayBuffer && pcm.byteLength > 0 && pcm.byteLength <= 8192 && pcm.byteLength % 2 === 0) call.wire.audio(pcm)
  }
  workspace(id: string, snapshot: LiveWorkspace) { this.current?.tools.receive(id, snapshot) }
  result(result: VoiceCommandExecutionResult) { this.current?.tools.result(result) }

  stop(error?: LiveFailure) {
    const call = this.current
    if (!call) return
    this.current = undefined
    call.wire.close()
    call.tools.close()
    this.host.resize(false)
    this.host.emit({ type: 'ended', id: call.id, error })
  }
}
