import type { PcmChunk } from '../domain/audio'
import type { VadResult, VoiceActivityDetector } from '../ports/vad'

export interface FakeVadOptions {
  readonly sampleRate?: number
  /** Peak amplitude above which a chunk counts as speech. */
  readonly threshold?: number
  /** Overrides the amplitude rule: decides from the chunk index (0-based). */
  readonly script?: (index: number, chunk: PcmChunk) => boolean
}

/** Decides speech from the loudness of each chunk (or from a script). */
export class FakeVad implements VoiceActivityDetector {
  readonly id = 'fake-vad'
  readonly sampleRate: number
  private readonly threshold: number
  private readonly script?: FakeVadOptions['script']
  private index = 0
  resets = 0

  constructor(options: FakeVadOptions = {}) {
    this.sampleRate = options.sampleRate ?? 16000
    this.threshold = options.threshold ?? 1000
    this.script = options.script
  }

  analyze(chunk: PcmChunk): VadResult {
    const index = this.index++
    let isSpeech: boolean
    if (this.script) {
      isSpeech = this.script(index, chunk)
    } else {
      let peak = 0
      for (const sample of chunk.samples) peak = Math.max(peak, Math.abs(sample))
      isSpeech = peak > this.threshold
    }
    return { probability: isSpeech ? 1 : 0, isSpeech }
  }

  reset(): void {
    this.resets++
    this.index = 0
  }
}
