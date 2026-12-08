import { resolveCallConfig } from '../../application/config'
import { runClip, type LoadedClip, type ReplayDeps } from './run-clip'
import { scoreClip, type ScoreOptions } from './score'
import { summarize, type BatteryReport } from './summary'

export interface BatteryMeta {
  readonly stt: string
  readonly vad: string
  readonly turnDetector: string
  readonly generatedAt: string
}

/** Plays every clip in its own fresh call and scores the runs. */
export async function runBattery(
  clips: readonly LoadedClip[],
  deps: ReplayDeps,
  meta: BatteryMeta,
  scoring: ScoreOptions = {},
): Promise<BatteryReport> {
  const scores = []
  for (const clip of clips) scores.push(scoreClip(clip.entry, await runClip(clip, deps), scoring))
  return { version: 1, generatedAt: meta.generatedAt, stt: meta.stt, vad: meta.vad, turnDetector: meta.turnDetector, config: resolveCallConfig(deps.config), summary: summarize(scores), clips: scores }
}
