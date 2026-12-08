import type { CallConfig } from '../../application/config'
import type { ClipScore } from './score'
import { percentile } from './text-metrics'

export interface BatterySummary {
  readonly clips: number
  readonly passed: number
  readonly failed: number
  readonly passRate: number
  /** Share of clips with exactly the expected number of turns. */
  readonly turnAccuracy: number
  readonly splitTurns: number
  readonly cutOffs: number
  readonly falseInterruptions: number
  readonly missedInterruptions: number
  readonly reopenedTurns: number
  /** Total word errors over total reference words; null when no clip has words. */
  readonly wer: number | null
  readonly endpointingP50?: number
  readonly endpointingP95?: number
  readonly totalP50?: number
  readonly totalP95?: number
}

export interface BatteryReport {
  readonly version: 1
  readonly generatedAt: string
  readonly stt: string
  readonly vad: string
  readonly turnDetector: string
  readonly config: CallConfig
  readonly summary: BatterySummary
  readonly clips: readonly ClipScore[]
}

const count = (scores: readonly ClipScore[], pick: (s: ClipScore) => boolean): number => scores.filter(pick).length

export function summarize(scores: readonly ClipScore[]): BatterySummary {
  const clips = scores.length
  const passed = count(scores, (s) => s.passed)
  const words = scores.reduce((sum, s) => sum + s.referenceWords, 0)
  const errors = scores.reduce((sum, s) => sum + s.werErrors, 0)
  const endpointing = scores.flatMap((s) => (s.endpointingMs === undefined ? [] : [s.endpointingMs]))
  const total = scores.flatMap((s) => (s.totalMs === undefined ? [] : [s.totalMs]))
  const optional = (key: string, value: number | undefined): Record<string, number> => (value === undefined ? {} : { [key]: value })
  return {
    clips,
    passed,
    failed: clips - passed,
    passRate: clips === 0 ? 0 : passed / clips,
    turnAccuracy: clips === 0 ? 0 : count(scores, (s) => s.turns === s.expectedTurns) / clips,
    splitTurns: scores.reduce((sum, s) => sum + s.splitTurns, 0),
    cutOffs: count(scores, (s) => s.cutOff),
    falseInterruptions: count(scores, (s) => s.falseInterruption),
    missedInterruptions: count(scores, (s) => s.missedInterruption),
    reopenedTurns: scores.reduce((sum, s) => sum + s.reopenedTurns, 0),
    wer: words === 0 ? null : errors / words,
    ...optional('endpointingP50', percentile(endpointing, 50)),
    ...optional('endpointingP95', percentile(endpointing, 95)),
    ...optional('totalP50', percentile(total, 50)),
    ...optional('totalP95', percentile(total, 95)),
  }
}
