import type { PcmChunk } from '../domain/audio'
import type { Clock } from '../ports/clock'
import type { TurnDetector, TurnVerdict } from '../ports/turn-detector'
import type { CallConfig } from './config'
import { looksUnfinished } from './unfinished-turn'

/** A turn detector that takes longer than this is ignored for the current pause. */
export const DETECTOR_TIMEOUT_MS = 400
/** How often the detector is asked again while the person stays silent and it says "not yet". */
export const DETECTOR_RECHECK_MS = 300

export interface TurnDecision {
  readonly commit: boolean
  /** When to decide again if `commit` is false. */
  readonly recheckInMs: number
}

export interface PauseInfo {
  readonly silenceMs: number
  readonly transcript: string
  readonly audioTail: PcmChunk | null
}

const COMMIT: TurnDecision = { commit: true, recheckInMs: 0 }

/** Decides, at each pause, whether the turn is over: the detector port first, the heuristic as fallback. */
export class EndOfTurnDecider {
  constructor(
    private readonly endpointing: CallConfig['endpointing'],
    private readonly clock: Clock,
    private readonly detector: TurnDetector | undefined,
    private readonly language: string | undefined,
  ) {}

  async decide(pause: PauseInfo): Promise<TurnDecision> {
    const startedAt = this.clock.now()
    if (pause.silenceMs >= this.endpointing.maxSilenceMs) return COMMIT

    if (this.detector) {
      const verdict = await this.ask(this.detector, pause)
      const silenceMs = pause.silenceMs + (this.clock.now() - startedAt)
      if (silenceMs >= this.endpointing.maxSilenceMs) return COMMIT
      if (verdict) {
        if (verdict.complete) return COMMIT
        const remaining = this.endpointing.maxSilenceMs - silenceMs
        return { commit: false, recheckInMs: Math.min(DETECTOR_RECHECK_MS, remaining) }
      }
      return this.heuristic({ ...pause, silenceMs })
    }
    return this.heuristic(pause)
  }

  private heuristic(pause: PauseInfo): TurnDecision {
    const { minSilenceMs, maxSilenceMs, unfinishedExtraMs } = this.endpointing
    const extra = looksUnfinished(pause.transcript, this.language) ? unfinishedExtraMs : 0
    const required = Math.min(maxSilenceMs, minSilenceMs + extra)
    if (pause.silenceMs >= required) return COMMIT
    return { commit: false, recheckInMs: required - pause.silenceMs }
  }

  /** The detector's verdict, or null when it threw or did not answer in time. */
  private ask(detector: TurnDetector, pause: PauseInfo): Promise<TurnVerdict | null> {
    return new Promise((resolve) => {
      const timer = this.clock.setTimeout(() => resolve(null), DETECTOR_TIMEOUT_MS)
      const settle = (verdict: TurnVerdict | null): void => {
        this.clock.clearTimeout(timer)
        resolve(verdict)
      }
      Promise.resolve()
        .then(() =>
          detector.evaluate({
            audioTail: pause.audioTail,
            transcript: pause.transcript,
            silenceMs: pause.silenceMs,
            language: this.language,
          }),
        )
        .then(settle, () => settle(null))
    })
  }
}
