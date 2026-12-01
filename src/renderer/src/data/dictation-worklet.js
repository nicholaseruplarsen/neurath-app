const { AudioWorkletProcessor, registerProcessor } = globalThis

class DictationPCM extends AudioWorkletProcessor {
  constructor() {
    super()
    this.samples = new Int16Array(1600)
    this.used = 0
    this.active = false
    this.port.onmessage = ({ data }) => {
      if (data === 'start') this.active = true
      if (data === 'stop') {
        this.active = false
        this.flush()
        this.port.postMessage('stopped')
      }
    }
  }
  flush() {
    if (!this.used) return
    const bytes = new ArrayBuffer(this.used * 2)
    const view = new DataView(bytes)
    for (let i = 0; i < this.used; i++) view.setInt16(i * 2, this.samples[i], true)
    this.port.postMessage(bytes, [bytes])
    this.used = 0
  }
  process(inputs) {
    if (!this.active) return true
    const input = inputs[0]?.[0]
    if (!input) return true
    for (const sample of input) {
      const value = Math.max(-1, Math.min(1, sample))
      this.samples[this.used++] = Math.round(value * (value < 0 ? 32768 : 32767))
      if (this.used === this.samples.length) this.flush()
    }
    return true
  }
}
registerProcessor('dictation-pcm', DictationPCM)
