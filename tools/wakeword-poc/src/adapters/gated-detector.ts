import { createRequire } from "node:module"
import { pcm16ToFloat } from "../audio/resample.ts"
import type { SpeechGate } from "./energy-gate.ts"
import { WAKE_WORD_SAMPLE_RATE, type WakeWordDetection, type WakeWordDetector } from "../ports/wake-word-detector.ts"

const require = createRequire(import.meta.url)
const WINDOW = 512 // Silero window at 16 kHz

/** Silero VAD (through sherpa-onnx) as a SpeechGate: costs real CPU, understands speech. */
export class SileroGate implements SpeechGate {
  private vad: any
  constructor(private readonly o: { model: string; threshold?: number }) {
    this.vad = this.make()
  }
  private make() {
    const sherpa = require("sherpa-onnx-node")
    return new sherpa.Vad(
      {
        sileroVad: { model: this.o.model, threshold: this.o.threshold ?? 0.5, minSilenceDuration: 0.1, minSpeechDuration: 0.05, windowSize: WINDOW, maxSpeechDuration: 30 },
        sampleRate: WAKE_WORD_SAMPLE_RATE,
        numThreads: 1,
        provider: "cpu",
        debug: false,
      },
      30,
    )
  }
  isSpeech(window: Int16Array): boolean {
    this.vad.acceptWaveform(pcm16ToFloat(window))
    const speech = this.vad.isDetected()
    while (!this.vad.isEmpty()) this.vad.pop()
    return speech
  }
  reset(): void {
    this.vad = this.make()
  }
  dispose(): void {
    this.vad = null
  }
}

export interface GateOptions {
  inner: WakeWordDetector
  gate: SpeechGate
  /** Short name used in the adapter id, e.g. "silero" or "energy". */
  gateName: string
  /** Audio kept before the gate fired and replayed into the detector when it opens. */
  preRollMs?: number
  /** The gate stays open this long after it stops reporting speech. */
  hangoverMs?: number
}

/**
 * Decorator: a cheap gate (Silero VAD or an energy detector) runs on every window; the wake word detector only sees audio while
 * the gate is open (activity, plus pre-roll and hangover). Detection timestamps are mapped back to the
 * outer stream clock.
 */
export class GatedDetector implements WakeWordDetector {
  readonly id: string
  private win = new Int16Array(WINDOW)
  private winFill = 0
  private consumed = 0 // samples in complete VAD windows (the gate clock)
  private fed = 0 // every sample accepted, for samplesConsumed
  private open = false
  private lastSpeechSample = 0
  private openedAtSample = 0
  private ring: Int16Array
  private ringFill = 0
  /** Samples fed to the inner detector since construction/reset (for the duty-cycle figure). */
  gatedSamples = 0
  private disposed = false

  constructor(private readonly o: GateOptions) {
    this.id = `${o.inner.id}+${o.gateName}`
    this.ring = new Int16Array(Math.round(((o.preRollMs ?? 400) / 1000) * WAKE_WORD_SAMPLE_RATE))
  }

  get samplesConsumed(): number {
    return this.fed
  }

  private pushRing(x: Int16Array) {
    const cap = this.ring.length
    if (x.length >= cap) {
      this.ring.set(x.subarray(x.length - cap))
      this.ringFill = cap
      return
    }
    this.ring.copyWithin(0, x.length)
    this.ring.set(x, cap - x.length)
    this.ringFill = Math.min(cap, this.ringFill + x.length)
  }

  async accept(frame: Int16Array): Promise<WakeWordDetection[]> {
    if (this.disposed) throw new Error("detector disposed")
    const out: WakeWordDetection[] = []
    this.fed += frame.length
    let pos = 0
    while (pos < frame.length) {
      const take = Math.min(WINDOW - this.winFill, frame.length - pos)
      this.win.set(frame.subarray(pos, pos + take), this.winFill)
      this.winFill += take
      pos += take
      if (this.winFill < WINDOW) break
      this.winFill = 0
      const win = this.win.slice()
      this.consumed += WINDOW
      const speech = this.o.gate.isSpeech(win)
      if (speech) this.lastSpeechSample = this.consumed
      const hang = ((this.o.hangoverMs ?? 600) / 1000) * WAKE_WORD_SAMPLE_RATE
      if (!this.open && speech) {
        this.open = true
        this.o.inner.reset()
        const pre = this.ring.subarray(this.ring.length - this.ringFill)
        this.openedAtSample = this.consumed - WINDOW - pre.length
        this.gatedSamples += pre.length
        out.push(...this.map(await this.o.inner.accept(pre)))
      }
      if (this.open) {
        this.gatedSamples += WINDOW
        out.push(...this.map(await this.o.inner.accept(win)))
        if (!speech && this.consumed - this.lastSpeechSample > hang) this.open = false
      } else {
        this.pushRing(win)
      }
    }
    return out
  }

  private map(dets: WakeWordDetection[]): WakeWordDetection[] {
    const base = (this.openedAtSample / WAKE_WORD_SAMPLE_RATE) * 1000
    return dets.map((d) => ({ ...d, timestampMs: Math.round(base + d.timestampMs) }))
  }

  reset(): void {
    if (this.disposed) throw new Error("detector disposed")
    this.o.gate.reset()
    this.o.inner.reset()
    this.winFill = 0
    this.consumed = 0
    this.fed = 0
    this.open = false
    this.ringFill = 0
    this.lastSpeechSample = 0
    this.gatedSamples = 0
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.o.inner.dispose()
    this.o.gate.dispose()
  }
}
