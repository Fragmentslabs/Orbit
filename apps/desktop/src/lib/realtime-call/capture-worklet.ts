/**
 * Microphone worklet, as source text loaded through a Blob URL (no extra file to serve). It only
 * batches the 128-sample render quanta into ~20 ms Float32 blocks and transfers them; resampling and
 * PCM16 conversion happen on the main thread in `frames.ts`, where they are tested.
 */
export const CALL_CAPTURE_PROCESSOR = "orbit-call-capture"

const SOURCE = `
class OrbitCallCapture extends AudioWorkletProcessor {
  constructor() {
    super()
    this.size = Math.max(128, Math.round(sampleRate * 0.02))
    this.buffer = new Float32Array(this.size)
    this.filled = 0
  }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0]
    if (!channel) return true
    for (let i = 0; i < channel.length; i++) {
      this.buffer[this.filled++] = channel[i]
      if (this.filled === this.size) {
        const out = this.buffer
        this.buffer = new Float32Array(this.size)
        this.filled = 0
        this.port.postMessage(out, [out.buffer])
      }
    }
    return true
  }
}
registerProcessor(${JSON.stringify(CALL_CAPTURE_PROCESSOR)}, OrbitCallCapture)
`

export function captureWorkletUrl(): string {
  return URL.createObjectURL(new Blob([SOURCE], { type: "application/javascript" }))
}
