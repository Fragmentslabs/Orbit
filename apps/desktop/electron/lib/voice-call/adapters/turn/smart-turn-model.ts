import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { hfResolveUrl, matchesPinnedFile } from '../../../model-pinning'
import manifest from './smart-turn-model.json'

/**
 * The Smart Turn v3 model on disk. What is downloaded is a COMMIT of the public Hugging Face
 * repository with the size and sha256 of the file (`smart-turn-model.json`), following the rule in
 * `electron/lib/model-pinning.ts`.
 */

export const SMART_TURN_MANIFEST = manifest
const MODEL_FILE = manifest.files[0]

export type SmartTurnDownloadProgress = (info: { received: number; total: number }) => void

export interface SmartTurnDownloadOptions {
  onProgress?: SmartTurnDownloadProgress
  /** Test seam; defaults to the global `fetch`. */
  fetchImpl?: typeof fetch
}

/** `<userData>/voice/models/smart-turn-v3/<file>`. `userDataDir` is `app.getPath('userData')`. */
export function smartTurnModelPath(userDataDir: string): string {
  return path.join(userDataDir, 'voice', 'models', manifest.id, MODEL_FILE.path)
}

/** Is the file on disk (by exact size; the hash was verified when it was downloaded)? */
export function smartTurnModelInstalled(userDataDir: string): boolean {
  try {
    return fs.statSync(smartTurnModelPath(userDataDir)).size === MODEL_FILE.bytes
  } catch {
    return false
  }
}

/**
 * Downloads the model if it is not there yet and returns its path. A no-op when the file already
 * has the pinned size. The bytes go to `<file>.part` and are renamed only after size and sha256
 * match, so a truncated or different file is never promoted to "installed".
 */
export async function downloadSmartTurnModel(userDataDir: string, options: SmartTurnDownloadOptions = {}): Promise<string> {
  const target = smartTurnModelPath(userDataDir)
  if (smartTurnModelInstalled(userDataDir)) return target
  await fsp.mkdir(path.dirname(target), { recursive: true })
  const url = hfResolveUrl(manifest.repo, manifest.revision, MODEL_FILE.path)
  const res = await (options.fetchImpl ?? fetch)(url, { redirect: 'follow' })
  if (!res.ok || !res.body) throw new Error(`download of ${MODEL_FILE.path} failed (${res.status})`)
  const total = Number(res.headers.get('content-length') ?? MODEL_FILE.bytes)
  const part = `${target}.part`
  const handle = await fsp.open(part, 'w')
  let received = 0
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      await handle.write(chunk)
      received += chunk.byteLength
      options.onProgress?.({ received, total })
    }
  } finally {
    await handle.close()
  }
  if (!(await matchesPinnedFile(part, MODEL_FILE))) {
    await fsp.rm(part, { force: true })
    throw new Error(`download of ${MODEL_FILE.path} does not match the pinned model (size or sha256)`)
  }
  await fsp.rename(part, target)
  return target
}
