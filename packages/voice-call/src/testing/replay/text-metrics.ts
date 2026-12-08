/** Lowercase, strip punctuation, collapse spaces. Number words are not expanded. */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function wordsOf(text: string): string[] {
  const normalized = normalizeText(text)
  return normalized === '' ? [] : normalized.split(' ')
}

/** Word-level Levenshtein distance (substitutions, insertions and deletions cost 1). */
export function editDistance(a: readonly string[], b: readonly string[]): number {
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      row.push(Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + cost))
    }
    previous = row
  }
  return previous[b.length]
}

export interface WerResult {
  readonly errors: number
  readonly referenceWords: number
  /** errors / referenceWords; 0 when both are empty, 1 when only the reference is empty. */
  readonly wer: number
}

export function wordErrorRate(reference: string, hypothesis: string): WerResult {
  const ref = wordsOf(reference)
  const errors = editDistance(ref, wordsOf(hypothesis))
  const wer = ref.length === 0 ? (errors === 0 ? 0 : 1) : errors / ref.length
  return { errors, referenceWords: ref.length, wer }
}

/** Nearest-rank percentile (p in 0..100); undefined for an empty list. */
export function percentile(values: readonly number[], p: number): number | undefined {
  if (values.length === 0) return undefined
  const sorted = [...values].sort((x, y) => x - y)
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length))
  return sorted[rank - 1]
}
