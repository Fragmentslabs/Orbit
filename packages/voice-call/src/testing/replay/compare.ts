import type { BatterySummary, BatteryReport } from './summary'

interface Metric {
  readonly key: keyof BatterySummary
  readonly label: string
  readonly lowerIsBetter: boolean
  /** Differences smaller than this are noise. */
  readonly tolerance: number
}

const METRICS: readonly Metric[] = [
  { key: 'passRate', label: 'pass rate', lowerIsBetter: false, tolerance: 0.001 },
  { key: 'turnAccuracy', label: 'turn accuracy', lowerIsBetter: false, tolerance: 0.001 },
  { key: 'splitTurns', label: 'split turns', lowerIsBetter: true, tolerance: 0 },
  { key: 'cutOffs', label: 'cut-off turns', lowerIsBetter: true, tolerance: 0 },
  { key: 'falseInterruptions', label: 'false interruptions', lowerIsBetter: true, tolerance: 0 },
  { key: 'missedInterruptions', label: 'missed interruptions', lowerIsBetter: true, tolerance: 0 },
  { key: 'wer', label: 'word error rate', lowerIsBetter: true, tolerance: 0.001 },
  { key: 'endpointingP50', label: 'endpointing p50 (ms)', lowerIsBetter: true, tolerance: 20 },
  { key: 'endpointingP95', label: 'endpointing p95 (ms)', lowerIsBetter: true, tolerance: 20 },
  { key: 'totalP50', label: 'total latency p50 (ms)', lowerIsBetter: true, tolerance: 20 },
  { key: 'totalP95', label: 'total latency p95 (ms)', lowerIsBetter: true, tolerance: 20 },
]

export interface Comparison {
  readonly improvements: readonly string[]
  readonly regressions: readonly string[]
  readonly unchanged: readonly string[]
}

const fmt = (value: number): string => (Number.isInteger(value) ? String(value) : value.toFixed(3))

/** Compares two reports metric by metric and clip by clip. */
export function compareReports(previous: BatteryReport, current: BatteryReport): Comparison {
  const improvements: string[] = []
  const regressions: string[] = []
  const unchanged: string[] = []
  for (const metric of METRICS) {
    const before = previous.summary[metric.key]
    const after = current.summary[metric.key]
    if (typeof before !== 'number' || typeof after !== 'number') continue
    const delta = after - before
    const line = `${metric.label}: ${fmt(before)} -> ${fmt(after)}`
    if (Math.abs(delta) <= metric.tolerance) unchanged.push(line)
    else if ((delta < 0) === metric.lowerIsBetter) improvements.push(line)
    else regressions.push(line)
  }
  const before = new Map(previous.clips.map((c) => [c.id, c.passed]))
  for (const clip of current.clips) {
    const was = before.get(clip.id)
    if (was === undefined || was === clip.passed) continue
    const line = `clip ${clip.id}: ${was ? 'PASS -> FAIL' : 'FAIL -> PASS'}`
    if (clip.passed) improvements.push(line)
    else regressions.push(`${line} (${clip.reasons.join('; ')})`)
  }
  return { improvements, regressions, unchanged }
}

export function formatComparison(comparison: Comparison): string {
  const section = (title: string, lines: readonly string[]): string[] => (lines.length === 0 ? [] : [`${title}:`, ...lines.map((l) => `  - ${l}`)])
  const parts = [...section('Improvements', comparison.improvements), ...section('Regressions', comparison.regressions), ...section('Unchanged', comparison.unchanged)]
  return parts.length === 0 ? 'Nothing to compare.' : parts.join('\n')
}
