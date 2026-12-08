import { describe, expect, it } from 'vitest'
import { runBattery } from './battery'
import { compareReports } from './compare'
import { formatMarkdown } from './report'
import { runClip } from './run-clip'
import { scoreClip } from './score'
import { oracleDeps } from './support'
import { syntheticClips } from './synth-clips'

const clips = syntheticClips()
const find = (id: string) => {
  const clip = clips.find((c) => c.entry.id === id)
  if (!clip) throw new Error(`no clip ${id}`)
  return clip
}
const play = async (id: string, deps = oracleDeps()) => {
  const clip = find(id)
  return scoreClip(clip.entry, await runClip(clip, deps))
}

describe('synthetic battery with the default config', () => {
  it('a 450 ms pause inside a sentence stays one turn', async () => {
    const score = await play('synth-breath-450')
    expect(score.turns).toBe(1)
    expect(score.passed).toBe(true)
    expect(score.committedText).toBe('quero saber o preço do plano mensal')
  })

  it('a 900 ms pause is repaired by the merge window (one turn, early commit counted)', async () => {
    const score = await play('synth-breath-900')
    expect(score.turns).toBe(1)
    expect(score.reopenedTurns).toBe(1)
    expect(score.passed).toBe(true)
  })

  it('a 2 s pause gives two turns', async () => {
    const score = await play('synth-long-pause-2000')
    expect(score.turns).toBe(2)
    expect(score.passed).toBe(true)
  })

  it('a 150 ms cough while the agent speaks does not interrupt', async () => {
    const score = await play('synth-cough')
    expect(score.falseInterruption).toBe(false)
    expect(score.turns).toBe(0)
    expect(score.passed).toBe(true)
  })

  it('a one-word "aham" does not interrupt either', async () => {
    expect((await play('synth-aham')).passed).toBe(true)
  })

  it('a 1.5 s sentence with words cuts the agent and becomes the next turn', async () => {
    const score = await play('synth-interrupt')
    expect(score.missedInterruption).toBe(false)
    expect(score.committedText).toBe('espera um momento por favor')
    expect(score.passed).toBe(true)
  })

  it('measures latency from the latency events', async () => {
    const score = await play('synth-short')
    expect(score.endpointingMs).toBeGreaterThanOrEqual(700)
    expect(score.totalMs).toBeGreaterThan(score.endpointingMs ?? 0)
  })
})

describe('the battery detects regressions', () => {
  const tight = oracleDeps({ config: { endpointing: { minSilenceMs: 200, maxSilenceMs: 2500, mergeWindowMs: 0, unfinishedExtraMs: 0 } } })

  it('a too-eager endpointing splits and cuts off the breath-pause clip', async () => {
    const score = await play('synth-breath-450', tight)
    expect(score.splitTurns).toBeGreaterThan(0)
    expect(score.cutOff).toBe(true)
    expect(score.passed).toBe(false)
  })

  it('a hair-trigger interruption policy lets the cough through', async () => {
    const score = await play('synth-cough', oracleDeps({ config: { interruption: { enabled: true, minSpeechMs: 50, minWords: 0 } } }))
    expect(score.falseInterruption).toBe(true)
    expect(score.passed).toBe(false)
  })

  it('disabled interruption misses the interruption', async () => {
    const score = await play('synth-interrupt', oracleDeps({ config: { interruption: { enabled: false, minSpeechMs: 350, minWords: 2 } } }))
    expect(score.missedInterruption).toBe(true)
  })

  it('reports and compares whole runs', async () => {
    const good = await runBattery(clips, oracleDeps(), { stt: 'oracle', vad: 'amplitude', turnDetector: 'none', generatedAt: 'a' })
    const bad = await runBattery(clips, tight, { stt: 'oracle', vad: 'amplitude', turnDetector: 'none', generatedAt: 'b' })
    expect(good.summary.failed).toBe(0)
    expect(bad.summary.failed).toBeGreaterThan(0)
    expect(formatMarkdown(bad)).toContain('FAIL')
    const diff = compareReports(good, bad)
    expect(diff.regressions.length).toBeGreaterThan(0)
    expect(compareReports(bad, good).improvements.length).toBeGreaterThan(0)
  })
})
