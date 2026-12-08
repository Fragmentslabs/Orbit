import type { UserTurn } from '../../domain/turn'
import type { LatencyReport } from '../../domain/events'
import type { ScenarioKind } from './manifest'
import type { ClipEntry } from './manifest'
import type { ClipRun } from './run-clip'
import { wordErrorRate } from './text-metrics'

export interface ScoreOptions {
  /** Highest word error rate a clip may have and still pass. */
  readonly maxWer?: number
}

export interface ClipScore {
  readonly id: string
  readonly scenario: ScenarioKind
  readonly tags: readonly string[]
  readonly expectedTurns: number
  readonly turns: number
  /** Early commits that the call took back by merging (the agent was never heard). */
  readonly reopenedTurns: number
  readonly referenceText: string
  readonly committedText: string
  readonly werErrors: number
  readonly referenceWords: number
  /** Null when the clip has no reference words or is a backchannel. */
  readonly wer: number | null
  /** A turn ended before the person finished and the call did not repair it. */
  readonly cutOff: boolean
  readonly splitTurns: number
  readonly mergedTurns: number
  readonly falseInterruption: boolean
  readonly missedInterruption: boolean
  readonly endpointingMs?: number
  readonly totalMs?: number
  readonly passed: boolean
  readonly reasons: readonly string[]
}

/** Drops the turns the call replaced by merging: a merged turn keeps the start of the first one. */
export function effectiveTurns(committed: readonly UserTurn[]): { turns: UserTurn[]; reopened: number } {
  const turns: UserTurn[] = []
  let reopened = 0
  for (const turn of committed) {
    const previous = turns[turns.length - 1]
    if (previous && previous.startedAtMs === turn.startedAtMs && turn.fragments > previous.fragments) {
      turns[turns.length - 1] = turn
      reopened++
    } else turns.push(turn)
  }
  return { turns, reopened }
}

export function scoreClip(entry: ClipEntry, run: ClipRun, options: ScoreOptions = {}): ClipScore {
  const maxWer = options.maxWer ?? 0.2
  const committed = run.events.flatMap((e) => (e.type === 'turn-committed' ? [e.turn] : []))
  const { turns, reopened } = effectiveTurns(run.hasPrimer ? committed.slice(1) : committed)
  const interrupted = run.events.filter((e) => e.type === 'interrupted').length
  const committedText = turns.map((t) => t.text).join(' ')
  const scoreWer = run.scenario !== 'backchannel' && entry.text.trim() !== ''
  const werResult = wordErrorRate(entry.text, committedText)

  const splitTurns = Math.max(0, turns.length - entry.expectedTurns)
  const mergedTurns = Math.max(0, entry.expectedTurns - turns.length)
  const cutOff = splitTurns > 0 && turns.slice(0, -1).some((t) => t.endedAtMs < run.clipSpeechEndMs)
  const expectsInterruption = run.scenario === 'interruption'
  const falseInterruption = run.scenario === 'backchannel' && interrupted > 0
  const missedInterruption = expectsInterruption && interrupted === 0

  const lastId = turns[turns.length - 1]?.id
  const latency: LatencyReport | undefined = run.events.flatMap((e) => (e.type === 'latency' && e.metrics.turnId === lastId ? [e.metrics] : [])).pop()

  const reasons: string[] = []
  if (run.agentNeverSpoke) reasons.push('the scripted agent never started talking, so the scenario could not run')
  if (cutOff) reasons.push(`the turn was cut off before the sentence ended (${turns.length} turns, expected ${entry.expectedTurns})`)
  else if (splitTurns > 0) reasons.push(`${turns.length} turns, expected ${entry.expectedTurns}`)
  if (mergedTurns > 0) reasons.push(`${turns.length} turns, expected ${entry.expectedTurns} (turns were merged)`)
  if (falseInterruption) reasons.push('a backchannel or cough interrupted the agent')
  if (missedInterruption) reasons.push('the agent was not interrupted')
  if (scoreWer && werResult.wer > maxWer) reasons.push(`word error rate ${(werResult.wer * 100).toFixed(0)}% above ${(maxWer * 100).toFixed(0)}%`)

  return {
    id: entry.id,
    scenario: run.scenario,
    tags: entry.tags,
    expectedTurns: entry.expectedTurns,
    turns: turns.length,
    reopenedTurns: reopened,
    referenceText: entry.text,
    committedText,
    werErrors: scoreWer ? werResult.errors : 0,
    referenceWords: scoreWer ? werResult.referenceWords : 0,
    wer: scoreWer ? werResult.wer : null,
    cutOff,
    splitTurns,
    mergedTurns,
    falseInterruption,
    missedInterruption,
    ...(latency?.endpointingMs !== undefined ? { endpointingMs: latency.endpointingMs } : {}),
    ...(latency?.totalMs !== undefined ? { totalMs: latency.totalMs } : {}),
    passed: reasons.length === 0,
    reasons,
  }
}
