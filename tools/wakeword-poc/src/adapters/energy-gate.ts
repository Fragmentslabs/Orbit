/**
 * Near-free speech gate: frame energy against a slowly adapting noise floor.
 * It reacts to anything louder than the room (TV, music, a door), so it is a power saver in front of the
 * detector, not a speech detector. Compare with the Silero gate, which costs real CPU.
 */
export interface SpeechGate {
  /** One window of PCM16; returns whether it looks like speech/activity. */
  isSpeech(window: Int16Array): boolean
  reset(): void
  dispose(): void
}

export class EnergyGate implements SpeechGate {
  private floorDb = -60
  private initialised = false
  constructor(private readonly o: { marginDb?: number; minAbsoluteDb?: number } = {}) {}

  isSpeech(w: Int16Array): boolean {
    let s = 0
    for (let i = 0; i < w.length; i++) {
      const v = w[i] / 32768
      s += v * v
    }
    const db = 10 * Math.log10(s / w.length + 1e-12)
    if (!this.initialised) {
      this.floorDb = db
      this.initialised = true
    }
    // fast to follow the floor down, very slow to follow it up (speech must not raise it)
    this.floorDb = db < this.floorDb ? this.floorDb + 0.2 * (db - this.floorDb) : this.floorDb + 0.0005 * (db - this.floorDb)
    return db > Math.max(this.floorDb + (this.o.marginDb ?? 9), this.o.minAbsoluteDb ?? -55)
  }
  reset(): void {
    this.initialised = false
  }
  dispose(): void {}
}
