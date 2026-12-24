import capture from './capture-worklet.js?raw'
import type { LiveFailure } from './contract'

export class LiveAudio {
  private ctx = new AudioContext({ latencyHint: 'interactive' })
  private stream?: MediaStream
  private node?: AudioWorkletNode
  private sources = new Set<AudioBufferSourceNode>()
  private next = 0
  private disposed = false
  private muted = false
  private meter = this.ctx.createAnalyser()
  private values = new Uint8Array(256)

  constructor(private send: (pcm: ArrayBuffer) => void, private playing: (active: boolean) => void,
    private failed: (error: LiveFailure) => void) {
    this.meter.fftSize = this.values.length
    this.meter.connect(this.ctx.destination)
  }

  private volume = 0
  level() {
    if (this.disposed) return 0
    if (!this.sources.size) return this.muted ? 0 : this.volume
    this.meter.getByteTimeDomainData(this.values)
    let peak = 0
    for (const value of this.values) peak = Math.max(peak, Math.abs(value - 128))
    return peak / 128
  }

  async open() {
    try {
      await this.ctx.resume()
      if (this.disposed) return
      // file:// 与开发服务器共用同一份随包发布的 worklet，避免从网络加载。
      const url = URL.createObjectURL(new Blob([capture], { type: 'text/javascript' }))
      try { await this.ctx.audioWorklet.addModule(url) } finally { URL.revokeObjectURL(url) }
      if (this.disposed) return
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      })
      if (this.disposed) {
        stream.getTracks().forEach(track => track.stop())
        return
      }
      this.stream = stream
      for (const track of stream.getAudioTracks()) track.onended = () => { if (!this.disposed) this.failed('audio') }
      const node = this.node = new AudioWorkletNode(this.ctx, 'agentos-live-capture', {
        numberOfInputs: 1, numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit',
      })
      node.onprocessorerror = () => { if (!this.disposed) this.failed('audio') }
      node.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
        if (this.disposed || this.muted) return
        let peak = 0
        for (const value of new Int16Array(data)) peak = Math.max(peak, Math.abs(value))
        this.volume = peak / 32768
        this.send(data)
      }
      this.ctx.createMediaStreamSource(stream).connect(node)
    } catch (e) {
      if (!this.disposed) this.failed(e instanceof DOMException && e.name === 'NotAllowedError' ? 'denied' : 'audio')
    }
  }

  mute(value: boolean) {
    this.muted = value
    this.node?.port.postMessage(value)
    this.stream?.getAudioTracks().forEach(track => { track.enabled = !value })
  }

  play(data: ArrayBuffer) {
    if (this.disposed) return
    if (this.next - this.ctx.currentTime > 30) return this.failed('audio')
    try {
      const pcm = new Int16Array(data)
      const buffer = this.ctx.createBuffer(1, pcm.length, 24000)
      const channel = buffer.getChannelData(0)
      for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i] / 32768
      const source = this.ctx.createBufferSource()
      source.buffer = buffer
      source.connect(this.meter)
      source.onended = () => {
        source.disconnect()
        if (this.sources.delete(source) && !this.sources.size) this.playing(false)
      }
      const start = Math.max(this.ctx.currentTime + 0.012, this.next)
      source.start(start)
      this.next = start + buffer.duration
      this.sources.add(source)
      if (this.sources.size === 1) this.playing(true)
    } catch { this.failed('audio') }
  }

  interrupt() {
    for (const source of this.sources) {
      source.onended = null
      source.stop()
      source.disconnect()
    }
    this.sources.clear()
    this.next = 0
    this.playing(false)
  }

  close() {
    if (this.disposed) return
    this.disposed = true
    this.interrupt()
    this.node?.port.close()
    this.stream?.getTracks().forEach(track => track.stop())
    void this.ctx.close().catch(() => {})
  }
}
