import type { PcmChunk, VadResult, VoiceActivityDetector } from '@orbit/voice-call'
import { isSpeech, SPEECH_LEVEL, trackNoise } from '@shared/voice-call'
import { FrameBuffer } from './frame-buffer'
import { pcmLevel } from './level'

export interface EnergyVadOptions {
  /** Sample rate of the audio (default 16000). */
  readonly sampleRate?: number
  /** Analysis frame, in milliseconds (default 20). */
  readonly frameMs?: number
  /** Consecutive loud frames before speech starts: a click or a cough is shorter (default 60 ms). */
  readonly onsetMs?: number
  /** Consecutive quiet frames before speech ends: the pause between two words (default 240 ms). */
  readonly hangoverMs?: number
}

/**
 * Speech detector on loudness alone, pure TypeScript.
 *
 * Each frame is turned into a level (dB scale, see `pcmLevel`) and judged by Orbit's own
 * `isSpeech`, with the room-noise estimate `trackNoise` keeps while nobody talks — so a fan raises
 * the bar instead of keeping the turn open. On top of it sits a debounce: speech starts after
 * `onsetMs` of loud frames and ends after `hangoverMs` of quiet ones.
 *
 * It cannot tell a voice from other loud sounds; use `SileroVad` where that matters.
 */
export class EnergyVad implements VoiceActivityDetector {
  readonly id = 'energy'
  readonly sampleRate: number
  private readonly frames: FrameBuffer
  private readonly onsetFrames: number
  private readonly hangoverFrames: number
  private speaking = false
  private noise = 0
  private loudRun = 0
  private quietRun = 0
  private probability = 0

  constructor(options: EnergyVadOptions = {}) {
    this.sampleRate = options.sampleRate ?? 16000
    const frameMs = options.frameMs ?? 20
    this.frames = new FrameBuffer(Math.max(1, Math.round((this.sampleRate * frameMs) / 1000)))
    this.onsetFrames = Math.max(1, Math.round((options.onsetMs ?? 60) / frameMs))
    this.hangoverFrames = Math.max(1, Math.round((options.hangoverMs ?? 240) / frameMs))
  }

  analyze(chunk: PcmChunk): VadResult {
    if (chunk.sampleRate !== this.sampleRate) {
      throw new RangeError(`EnergyVad expects ${this.sampleRate} Hz audio, got ${chunk.sampleRate} Hz`)
    }
    let peak = 0
    let sawFrame = false
    for (const frame of this.frames.push(chunk.samples)) {
      sawFrame = true
      peak = Math.max(peak, this.step(pcmLevel(frame)))
    }
    // A chunk too short to complete a frame carries over the previous verdict.
    return { probability: sawFrame ? peak : this.probability, isSpeech: this.speaking }
  }

  reset(): void {
    this.frames.reset()
    this.speaking = false
    this.noise = 0
    this.loudRun = 0
    this.quietRun = 0
    this.probability = 0
  }

  /** Advances the state by one frame; returns the speech probability of that frame. */
  private step(level: number): number {
    const loud = isSpeech(level, this.speaking, this.noise)
    if (this.speaking) {
      this.quietRun = loud ? 0 : this.quietRun + 1
      if (this.quietRun >= this.hangoverFrames) {
        this.speaking = false
        this.loudRun = 0
      }
    } else {
      this.loudRun = loud ? this.loudRun + 1 : 0
      if (this.loudRun >= this.onsetFrames) {
        this.speaking = true
        this.quietRun = 0
        this.loudRun = 0
      }
      // Only the quiet frames describe the room; a loud one may be the start of a word.
      if (!loud) this.noise = trackNoise(this.noise, level)
    }
    this.probability = this.speaking ? Math.max(0.5, scale(level, this.noise)) : Math.min(scale(level, this.noise), 0.49)
    return this.probability
  }
}

/** Maps a level above the room noise to 0..1; the speech threshold lands at 0.5. */
function scale(level: number, noise: number): number {
  const span = Math.max(SPEECH_LEVEL - noise, 0.05)
  return Math.min(1, Math.max(0, (0.5 * (level - noise)) / span))
}
