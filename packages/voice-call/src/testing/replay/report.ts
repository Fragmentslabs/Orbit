import type { ClipScore } from './score'
import type { BatteryReport } from './summary'

const ms = (value: number | undefined): string => (value === undefined ? '-' : `${Math.round(value)}`)
const pct = (value: number | null): string => (value === null ? '-' : `${(value * 100).toFixed(1)}%`)

function row(score: ClipScore): string {
  const turns = `${score.turns}/${score.expectedTurns}`
  const wer = score.wer === null ? '-' : pct(score.wer)
  const result = score.passed ? 'PASS' : `FAIL: ${score.reasons.join('; ')}`
  return `| ${score.id} | ${score.scenario} | ${turns} | ${wer} | ${ms(score.endpointingMs)} | ${ms(score.totalMs)} | ${result} |`
}

/** The report as markdown: a summary block and one table row per clip. */
export function formatMarkdown(report: BatteryReport): string {
  const s = report.summary
  const lines = [
    `# Voice battery (${report.stt} + ${report.vad}, turn detector: ${report.turnDetector})`,
    '',
    `- Clips: ${s.clips} (${s.passed} passed, ${s.failed} failed, pass rate ${pct(s.passRate)})`,
    `- Turn count correct: ${pct(s.turnAccuracy)}; split turns: ${s.splitTurns}; cut off: ${s.cutOffs}; early commits repaired by merge: ${s.reopenedTurns}`,
    `- False interruptions: ${s.falseInterruptions}; missed interruptions: ${s.missedInterruptions}`,
    `- Word error rate: ${pct(s.wer)}`,
    `- Endpointing latency p50/p95: ${ms(s.endpointingP50)} / ${ms(s.endpointingP95)} ms`,
    `- Total latency (end of speech to first audio) p50/p95: ${ms(s.totalP50)} / ${ms(s.totalP95)} ms`,
    '',
    '| clip | scenario | turns | WER | endpoint ms | total ms | result |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...report.clips.map(row),
  ]
  return lines.join('\n')
}
