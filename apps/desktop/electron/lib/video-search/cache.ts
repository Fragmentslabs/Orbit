import type { VideoResult } from './types'

/**
 * The results of the last search, by id: the agent picks by the short id (`ia:…`, `wc:…`) and the
 * import needs the address and the credit — keeping them here keeps the MODEL from typing a URL
 * and a license, which is where a transcription mistake would give a clip the wrong credit.
 */

const TTL_MS = 2 * 60 * 60 * 1000
const MAX_ENTRIES = 600

const entries = new Map<string, { result: VideoResult; at: number }>()

export function rememberVideoResults(results: VideoResult[], now = Date.now()): void {
  for (const result of results) {
    entries.delete(result.id)
    entries.set(result.id, { result, at: now })
  }
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value
    if (oldest === undefined) break
    entries.delete(oldest)
  }
}

export function recallVideoResult(id: string, now = Date.now()): VideoResult | null {
  const hit = entries.get(id.trim())
  if (!hit) return null
  if (now - hit.at > TTL_MS) {
    entries.delete(id.trim())
    return null
  }
  return hit.result
}

export function clearVideoResultCache(): void {
  entries.clear()
}
