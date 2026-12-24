// AudioWorklet 全局的 sampleRate 是硬件采样率。跨块保留分数余量，避免 44.1 kHz 下累计漂移。
class LiveCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.ratio = sampleRate / 16000
    this.left = this.ratio
    this.sum = 0
    this.index = 0
    this.buffer = new Int16Array(640)
    this.port.onmessage = ({ data }) => {
      this.paused = data
      this.sum = this.index = 0
      this.left = this.ratio
    }
  }

  process(inputs) {
    const input = inputs[0]?.[0]
    if (this.paused || !input) return true
    for (const sample of input) {
      let remaining = 1
      while (remaining > 1e-8) {
        const weight = Math.min(remaining, this.left)
        this.sum += weight * sample
        this.left -= weight
        remaining -= weight
        if (this.left > 1e-8) continue
        const normalized = Math.min(1, Math.max(-1, this.sum / this.ratio))
        this.buffer[this.index++] = Math.round(normalized * (normalized < 0 ? 32768 : 32767))
        this.sum = 0
        this.left = this.ratio
        if (this.index === this.buffer.length) {
          this.port.postMessage(this.buffer.buffer, [this.buffer.buffer])
          this.buffer = new Int16Array(640)
          this.index = 0
        }
      }
    }
    return true
  }
}

registerProcessor('agentos-live-capture', LiveCapture)
