export interface Span {
  readonly startMs: number
  readonly endMs: number
}

export interface SegmentOptions {
  readonly frameMs?: number
  /** How far above the noise floor a frame must be to count as speech. */
  readonly marginDb?: number
  /** Gaps shorter than this stay inside a segment (the silence inside a word). */
  readonly minGapMs?: number
  /** Segments shorter than this are dropped. */
  readonly minSpeechMs?: number
}

/** RMS level of each frame in dBFS (digital silence is -120). */
export function frameLevelsDb(samples: Int16Array, sampleRate: number, frameMs: number): number[] {
  const size = Math.max(1, Math.round((sampleRate * frameMs) / 1000))
  const levels: number[] = []
  for (let start = 0; start < samples.length; start += size) {
    const end = Math.min(samples.length, start + size)
    let sum = 0
    for (let i = start; i < end; i++) sum += (samples[i] / 32768) ** 2
    const rms = Math.sqrt(sum / (end - start))
    levels.push(rms > 1e-6 ? 20 * Math.log10(rms) : -120)
  }
  return levels
}

function quantile(values: readonly number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
}

/**
 * Finds where the person is talking in a whole clip, from loudness alone. The threshold sits a
 * margin above the clip's own noise floor (so a noisy room works), never above 20 dB below the
 * peak (so a clip that is all speech still counts as speech).
 */
export function findSpeechSegments(samples: Int16Array, sampleRate: number, options: SegmentOptions = {}): Span[] {
  const frameMs = options.frameMs ?? 10
  const levels = frameLevelsDb(samples, sampleRate, frameMs)
  if (levels.length === 0) return []
  const floor = quantile(levels, 0.1)
  const peak = quantile(levels, 0.95)
  const threshold = Math.max(-55, Math.min(floor + (options.marginDb ?? 12), peak - 20))
  const minGapFrames = Math.ceil((options.minGapMs ?? 150) / frameMs)
  const minSpeechFrames = Math.ceil((options.minSpeechMs ?? 40) / frameMs)

  const runs: { start: number; end: number }[] = []
  levels.forEach((level, index) => {
    if (level <= threshold) return
    const last = runs[runs.length - 1]
    if (last && index - last.end <= minGapFrames) last.end = index + 1
    else runs.push({ start: index, end: index + 1 })
  })
  return runs
    .filter((run) => run.end - run.start >= minSpeechFrames)
    .map((run) => ({ startMs: run.start * frameMs, endMs: Math.min(run.end * frameMs, (samples.length / sampleRate) * 1000) }))
}
