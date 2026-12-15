import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { hfResolveUrl, matchesPinnedFile } from '../../../model-pinning'
import { ROUTER_BUNDLE_DIR, ROUTER_BUNDLE_META } from './bundle.mjs'
import manifest from './router-model.json'

/**
 * The intent router model on disk. Same rules as the other downloadable models (see
 * `electron/lib/model-pinning.ts`): a commit-pinned HuggingFace URL, exact size, sha256.
 *
 * Where the model is looked for, in this order (`resolveRouterModel`):
 *  1. `ORBIT_ROUTER_MODEL_DIR` (development): a folder that already holds `tokenizer.json` and
 *     `onnx/model_int8.onnx`, e.g. the PoC's `models/mmbert-small-intent`. Never downloaded into.
 *  2. The copy bundled in the app (`<resources>/router-model`, put there by the build, see
 *     `bundle.mjs`), trusted only when its bundle manifest matches the files and the pinned checksums.
 *  3. The download into `<userData>/overlay/router/<id>/`, the fallback of builds without a bundle;
 *     it only works once the manifest says `hosted: true`.
 */

export const ROUTER_MANIFEST = manifest
export const ROUTER_MODEL_FILE = 'onnx/model_int8.onnx'
export const ROUTER_TOKENIZER_FILE = 'tokenizer.json'

export type RouterDownloadProgress = (info: { received: number; total: number }) => void

export interface RouterDownloadOptions {
  onProgress?: RouterDownloadProgress
  fetchImpl?: typeof fetch
}

/** Total bytes of the download, for the consent text. */
export const ROUTER_DOWNLOAD_BYTES = manifest.files.reduce((sum, file) => sum + file.bytes, 0)

export type RouterModelSource = 'override' | 'bundled' | 'downloaded' | 'missing'

export interface RouterModelLocation {
  readonly source: RouterModelSource
  /** The folder in use; for `missing`, where a download would go. */
  readonly dir: string
  /** Bytes of the files on disk (0 when missing). */
  readonly bytes: number
}

export interface RouterModelPlaces {
  readonly userDataDir: string
  /** `process.resourcesPath` of a packaged app; absent in development. */
  readonly resourcesPath?: string | null
  readonly env?: Record<string, string | undefined>
}

export function downloadedRouterModelDir(userDataDir: string): string {
  return path.join(userDataDir, 'overlay', 'router', manifest.id)
}

function sizesOf(dir: string, expected: (file: { path: string; bytes: number }) => (size: number) => boolean): number | null {
  let total = 0
  for (const file of manifest.files) {
    try {
      const size = fs.statSync(path.join(dir, file.path)).size
      if (!expected(file)(size)) return null
      total += size
    } catch {
      return null
    }
  }
  return total
}

/** The bundle counts only when its own manifest agrees with the files and, once pinned, with router-model.json. */
function bundledBytes(dir: string): number | null {
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(dir, ROUTER_BUNDLE_META), 'utf8')) as {
      files?: { path: string; bytes: number; sha256: string }[]
    }
    for (const file of manifest.files) {
      const entry = meta.files?.find((f) => f.path === file.path)
      if (!entry) return null
      if (file.sha256 && entry.sha256 !== file.sha256) return null
    }
    return sizesOf(dir, (file) => (size) => size > 0 && size === meta.files?.find((f) => f.path === file.path)?.bytes)
  } catch {
    return null
  }
}

export function resolveRouterModel({ userDataDir, resourcesPath, env = process.env }: RouterModelPlaces): RouterModelLocation {
  const override = env.ORBIT_ROUTER_MODEL_DIR
  if (override) {
    const bytes = sizesOf(override, () => (size) => size > 0)
    if (bytes !== null) return { source: 'override', dir: override, bytes }
  }
  if (resourcesPath) {
    const dir = path.join(resourcesPath, ROUTER_BUNDLE_DIR)
    const bytes = bundledBytes(dir)
    if (bytes !== null) return { source: 'bundled', dir, bytes }
  }
  const dir = downloadedRouterModelDir(userDataDir)
  const bytes = sizesOf(dir, (file) => (size) => size === file.bytes)
  return bytes !== null ? { source: 'downloaded', dir, bytes } : { source: 'missing', dir, bytes: 0 }
}

/** Downloads what is missing and returns the folder. Refuses while the manifest is a placeholder. */
export async function downloadRouterModel(userDataDir: string, options: RouterDownloadOptions = {}): Promise<string> {
  const dir = downloadedRouterModelDir(userDataDir)
  if (sizesOf(dir, (file) => (size) => size === file.bytes) !== null) return dir
  if (!manifest.hosted) throw new Error('the router model is not published yet (router-model.json is a placeholder)')
  for (const file of manifest.files) {
    const target = path.join(dir, file.path)
    if (fs.existsSync(target) && (await matchesPinnedFile(target, file))) continue
    await fsp.mkdir(path.dirname(target), { recursive: true })
    const res = await (options.fetchImpl ?? fetch)(hfResolveUrl(manifest.repo, manifest.revision, file.path), { redirect: 'follow' })
    if (!res.ok || !res.body) throw new Error(`download of ${file.path} failed (${res.status})`)
    const part = `${target}.part`
    const handle = await fsp.open(part, 'w')
    let received = 0
    try {
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        await handle.write(chunk)
        received += chunk.byteLength
        options.onProgress?.({ received, total: file.bytes })
      }
    } finally {
      await handle.close()
    }
    if (!(await matchesPinnedFile(part, file))) {
      await fsp.rm(part, { force: true })
      throw new Error(`download of ${file.path} does not match the pinned model (size or sha256)`)
    }
    await fsp.rename(part, target)
  }
  return dir
}

/** Removes a downloaded copy (never the development override). */
export async function removeRouterModel(userDataDir: string): Promise<void> {
  await fsp.rm(downloadedRouterModelDir(userDataDir), { recursive: true, force: true })
}
