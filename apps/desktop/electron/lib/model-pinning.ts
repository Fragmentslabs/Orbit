import fs from 'node:fs'
import { createHash } from 'node:crypto'

/**
 * The rule every downloadable MODEL file of the app has to follow, in one place.
 *
 * A model is a large file fetched from a third party the first time the person needs it.
 * Two incidents taught what happens when the origin is allowed to move under the catalog:
 * a republished GitHub release asset made every Parakeet download fail with "incomplete
 * download" (the size pinned in the catalog was one release old), and a branch URL
 * (`resolve/main`) would change the bytes silently the day the author pushed a new version.
 *
 * So every file in a catalog must be:
 *
 *   1. IMMUTABLE — a HuggingFace `resolve/<40-hex commit>/<path>` URL. A commit never changes
 *      its content, so the same URL gives the same bytes forever. Branches (`main`), tags and
 *      "latest" release assets are refused.
 *   2. SIZED — `bytes` is the exact size, checked at the end of the download and before the
 *      file is trusted on disk.
 *   3. HASHED — `sha256` is required from `SHA256_REQUIRED_FROM_BYTES` up. HuggingFace
 *      publishes it for every LFS file; the small non-LFS files (tokens, configs) are covered
 *      by the commit pin plus the size.
 *
 * `model-catalogs.test.ts` runs this over every catalog, so adding a model that breaks the
 * rule fails CI instead of failing on a user's machine months later.
 */

/** A file of a model, as a catalog declares it. */
export interface PinnedFile {
  url: string
  bytes: number
  sha256?: string
}

/** From this size up a file has to carry its sha256. */
export const SHA256_REQUIRED_FROM_BYTES = 1_000_000

const COMMIT_RE = /^[0-9a-f]{40}$/
const SHA256_RE = /^[0-9a-f]{64}$/

/** `https://huggingface.co/<repo>/resolve/<commit>/<path>` — the only immutable form accepted. */
export function hfResolveUrl(repo: string, revision: string, filePath: string): string {
  if (!COMMIT_RE.test(revision)) {
    throw new Error(`revision of ${repo} must be a 40-hex commit, not "${revision}"`)
  }
  return `https://huggingface.co/${repo}/resolve/${revision}/${filePath}`
}

/** Does the URL point at a commit-pinned HuggingFace file? */
export function isImmutableUrl(url: string): boolean {
  const match = /^https:\/\/huggingface\.co\/[^/]+\/[^/]+\/resolve\/([^/]+)\/.+/.exec(url)
  return Boolean(match && COMMIT_RE.test(match[1]))
}

/**
 * What is wrong with a catalog entry, as readable sentences (empty = it follows the rule).
 *
 * `allowMutableUrl` is for the rare origin that has no pinned copy (see the Silero VAD in
 * `voice/catalog.ts`): the URL may move, but the sha256 is mandatory, so a changed file fails
 * loudly instead of installing unknown bytes.
 */
export function pinningProblems(file: PinnedFile, options: { allowMutableUrl?: boolean } = {}): string[] {
  const problems: string[] = []
  if (!options.allowMutableUrl && !isImmutableUrl(file.url)) {
    problems.push(`url is not a commit-pinned HuggingFace file: ${file.url}`)
  }
  if (!Number.isInteger(file.bytes) || file.bytes <= 0) problems.push(`bytes must be a positive integer (got ${file.bytes})`)
  const hashRequired = options.allowMutableUrl || file.bytes >= SHA256_REQUIRED_FROM_BYTES
  if (hashRequired && !file.sha256) problems.push(`sha256 is required (${file.bytes} bytes)`)
  if (file.sha256 && !SHA256_RE.test(file.sha256)) problems.push(`sha256 is not 64 lowercase hex characters`)
  return problems
}

/** sha256 of a file on disk, read in chunks (a model can be hundreds of MB). */
export async function sha256OfFile(file: string): Promise<string> {
  const hash = createHash('sha256')
  const stream = fs.createReadStream(file)
  for await (const chunk of stream) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/**
 * Is the file on disk exactly what the catalog says? Size first (cheap), then the hash when
 * the catalog has one. Used by downloaders that do not have the resumable machinery of the
 * voice one.
 */
export async function matchesPinnedFile(file: string, expected: { bytes: number; sha256?: string }): Promise<boolean> {
  let size: number
  try {
    size = fs.statSync(file).size
  } catch {
    return false
  }
  if (size !== expected.bytes) return false
  if (!expected.sha256) return true
  return (await sha256OfFile(file)) === expected.sha256
}
