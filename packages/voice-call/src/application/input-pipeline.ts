import type { PcmChunk } from '../domain/audio'
import { AudioRing } from './audio-ring'
import { StreamResampler } from './resampler'

/** How much recent input audio is kept for the turn detector and for speech pre-roll. */
export const INPUT_RING_MS = 8000

export interface ProcessedAudio {
  /** The chunk at the VAD's sample rate. */
  readonly vad: PcmChunk
  /** The chunk at the STT's sample rate. */
  readonly stt: PcmChunk
}

interface Resamplers {
  readonly sourceRate: number
  readonly vad: StreamResampler
  readonly stt: StreamResampler
}

/**
 * Converts microphone chunks of any size and rate to what the VAD and the STT want, and keeps the
 * last seconds of STT-rate audio.
 */
export class InputPipeline {
  private readonly ring: AudioRing
  private resamplers: Resamplers | null = null

  constructor(
    private readonly vadRate: number,
    private readonly sttRate: number,
  ) {
    this.ring = new AudioRing(sttRate, INPUT_RING_MS)
  }

  process(chunk: PcmChunk): ProcessedAudio {
    const { vad, stt } = this.resamplersFor(chunk.sampleRate)
    const vadChunk: PcmChunk = { samples: vad.process(chunk.samples), sampleRate: this.vadRate, timestampMs: chunk.timestampMs }
    const sttChunk: PcmChunk = { samples: stt.process(chunk.samples), sampleRate: this.sttRate, timestampMs: chunk.timestampMs }
    this.ring.append(sttChunk)
    return { vad: vadChunk, stt: sttChunk }
  }

  /** The last `ms` of input at the STT rate, ending now. */
  recent(ms: number): PcmChunk | null {
    return this.ring.recent(ms)
  }

  // The source rate is only known from the first chunk (and may change if the device does).
  private resamplersFor(sourceRate: number): Resamplers {
    if (this.resamplers?.sourceRate !== sourceRate) {
      this.resamplers = {
        sourceRate,
        vad: new StreamResampler(sourceRate, this.vadRate),
        stt: new StreamResampler(sourceRate, this.sttRate),
      }
    }
    return this.resamplers
  }
}
