import type { PcmChunk } from '../../domain/audio'
import { chunkDurationMs } from '../../domain/audio'
import type { VadResult, VoiceActivityDetector } from '../../ports/vad'

export interface AmplitudeVadOptions {
  readonly sampleRate?: number
  /** Speech must be at least this far above the tracked noise floor. */
  readonly marginDb?: number
  /** Absolute floor of the threshold in dBFS. */
  readonly minLevelDb?: number
  /** Loud time needed before speech starts. */
  readonly onsetMs?: number
  /** Quiet time needed before speech ends. */
  readonly hangoverMs?: number
}

/** Loudness-only detector with an adaptive noise floor and onset/hangover debounce. */
export class AmplitudeVad implements VoiceActivityDetector {
  readonly id = 'amplitude'
  readonly sampleRate: number
  private noiseDb: number | null = null
  private speaking = false
  private loudMs = 0
  private quietMs = 0

  constructor(private readonly options: AmplitudeVadOptions = {}) {
    this.sampleRate = options.sampleRate ?? 16000
  }

  analyze(chunk: PcmChunk): VadResult {
    const ms = chunkDurationMs(chunk)
    let sum = 0
    for (const sample of chunk.samples) sum += (sample / 32768) ** 2
    const rms = Math.sqrt(sum / Math.max(1, chunk.samples.length))
    const level = rms > 1e-6 ? 20 * Math.log10(rms) : -120
    this.noiseDb ??= Math.min(level, -50)
    const threshold = Math.max(this.options.minLevelDb ?? -50, this.noiseDb + (this.options.marginDb ?? 12))
    const loud = level > threshold
    if (loud) {
      this.loudMs += ms
      this.quietMs = 0
    } else {
      this.quietMs += ms
      this.loudMs = 0
      if (!this.speaking) this.noiseDb = this.noiseDb * 0.9 + Math.max(level, -90) * 0.1
    }
    if (!this.speaking && this.loudMs >= (this.options.onsetMs ?? 60)) this.speaking = true
    else if (this.speaking && this.quietMs >= (this.options.hangoverMs ?? 240)) this.speaking = false
    return { probability: loud ? 1 : 0, isSpeech: this.speaking }
  }

  reset(): void {
    this.noiseDb = null
    this.speaking = false
    this.loudMs = 0
    this.quietMs = 0
  }
}
