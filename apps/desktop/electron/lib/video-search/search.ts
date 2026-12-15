import { matchesLicense } from '../image-search/providers'
import { GRACE_MS, USER_AGENT, interleave } from '../image-search/search'
import { parseArchive, parseCommonsVideos } from './providers'
import type { Fetcher, VideoProvider, VideoResult, VideoSearchOptions, VideoSearchOutcome } from './types'

/**
 * The search itself: builds each provider's request, joins and filters what comes back — the
 * same shape as the image search. Neither provider asks for a key; a failure or a rate limit of
 * one becomes a WARNING and the search goes on with the other.
 */

const ARCHIVE_ENDPOINT = 'https://archive.org/advancedsearch.php'
const COMMONS_ENDPOINT = 'https://commons.wikimedia.org/w/api.php'
const REQUEST_TIMEOUT_MS = 25_000
export const MAX_VIDEO_RESULTS = 12
/** Above this a clip is not offered: a 700 MB file is not what a b-roll search is for. */
export const MAX_VIDEO_BYTES = 400 * 1024 * 1024

/** Search words made safe for the Lucene syntax of the Internet Archive. */
export function archiveTerms(query: string): string[] {
  return query
    .replace(/["():[\]{}^~*?\\/!<>=+&|-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0 && !/^(and|or|not)$/i.test(w))
    .slice(0, 6)
}

export function archiveUrl(opts: VideoSearchOptions): string {
  const terms = archiveTerms(opts.query)
  const all = terms.join(' AND ')
  const text = `(title:(${all}) OR subject:(${all}))`
  const license = opts.license === 'public-domain' ? ' AND (licenseurl:*publicdomain* OR licenseurl:*zero*)' : ' AND licenseurl:*'
  const params = new URLSearchParams({
    q: `${text} AND mediatype:movies${license}`,
    rows: String(Math.min(50, opts.limit * 4)),
    output: 'json',
  })
  for (const field of ['identifier', 'title', 'creator', 'licenseurl', 'year', 'description']) params.append('fl[]', field)
  params.append('sort[]', 'downloads desc')
  return `${ARCHIVE_ENDPOINT}?${params}`
}

export function commonsVideoUrl(opts: VideoSearchOptions): string {
  const params = new URLSearchParams({
    action: 'query',
    format: 'json',
    generator: 'search',
    gsrsearch: `${opts.query} filetype:video`,
    gsrnamespace: '6',
    gsrlimit: String(Math.min(50, opts.limit * 4)),
    prop: 'imageinfo',
    iiprop: 'url|size|mime|mediatype|extmetadata',
    iiurlwidth: '640',
    origin: '*',
  })
  return `${COMMONS_ENDPOINT}?${params}`
}

function orientationOf(width: number, height: number): 'landscape' | 'portrait' | 'square' {
  const ratio = width / height
  if (ratio > 1.15) return 'landscape'
  if (ratio < 0.87) return 'portrait'
  return 'square'
}

/** Does the result fit what was asked? What a provider does not say about a file is not held against it. */
export function acceptable(result: VideoResult, opts: VideoSearchOptions): boolean {
  if (!matchesLicense(result.credit.license, opts.license)) return false
  if (result.sizeBytes !== undefined && result.sizeBytes > MAX_VIDEO_BYTES) return false
  if (result.width !== undefined && result.width < opts.minWidth) return false
  if (opts.orientation && result.width && result.height && orientationOf(result.width, result.height) !== opts.orientation) return false
  if (opts.maxDurationSec && result.durationSec !== undefined && result.durationSec > opts.maxDurationSec) return false
  return true
}

const LABEL: Record<VideoProvider, string> = { archive: 'Internet Archive', commons: 'Wikimedia Commons' }

async function fromProvider(provider: VideoProvider, opts: VideoSearchOptions, fetcher: Fetcher): Promise<{ results: VideoResult[]; warning?: string }> {
  try {
    const res = await fetcher(provider === 'archive' ? archiveUrl(opts) : commonsVideoUrl(opts), {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!res.ok) {
      return {
        results: [],
        warning: res.status === 429 ? `${LABEL[provider]}: rate limit reached — try again in a minute` : `${LABEL[provider]}: request failed (${res.status})`,
      }
    }
    const json = await res.json()
    return { results: provider === 'archive' ? parseArchive(json) : parseCommonsVideos(json) }
  } catch (err) {
    return { results: [], warning: `${LABEL[provider]}: ${err instanceof Error ? err.message : String(err)}` }
  }
}

/** Waits for the providers without letting the slowest hold the answer (the same rule as the image search). */
async function gather(providers: VideoProvider[], opts: VideoSearchOptions, fetcher: Fetcher, graceMs: number) {
  const slots: Array<{ results: VideoResult[]; warning?: string } | undefined> = providers.map(() => undefined)
  const pending = providers.map((p, i) =>
    fromProvider(p, opts, fetcher).then((outcome) => {
      slots[i] = outcome
    }),
  )
  const first = new Promise<void>((resolve) => {
    for (const job of pending) {
      void job.then(() => {
        if (slots.some((s) => s && s.results.length > 0)) resolve()
      })
    }
  })
  const all = Promise.all(pending).then(() => undefined)
  await Promise.race([all, first.then(() => new Promise<void>((resolve) => setTimeout(resolve, graceMs)))])
  return slots.map((slot, i) => slot ?? { results: [], warning: `${LABEL[providers[i]]}: too slow — repeat the search to include it` })
}

export async function searchVideos(opts: VideoSearchOptions, fetcher: Fetcher = fetch, graceMs = GRACE_MS): Promise<VideoSearchOutcome> {
  const settled = await gather(opts.providers, opts, fetcher, graceMs)
  const warnings = settled.flatMap((s) => (s.warning ? [s.warning] : []))
  const lists = settled.map((s) => s.results.filter((r) => acceptable(r, opts)))
  const seen = new Set<string>()
  const results: VideoResult[] = []
  for (const result of interleave(lists)) {
    if (seen.has(result.credit.sourceUrl)) continue
    seen.add(result.credit.sourceUrl)
    results.push(result)
    if (results.length >= opts.limit) break
  }
  return { results, warnings }
}
