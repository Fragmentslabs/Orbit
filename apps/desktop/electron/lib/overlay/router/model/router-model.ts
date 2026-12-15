import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { hfResolveUrl, matchesPinnedFile } from '../../../model-pinning'
import manifest from './router-model.json'

/**
 * The intent router model on disk. Same rules as the other downloadable models (see
 * `electron/lib/model-pinning.ts`): a commit-pinned HuggingFace URL, exact size, sha256.
 *
 * Two ways to have it:
 *  - `ORBIT_ROUTER_MODEL_DIR` (development): a folder that already holds `tokenizer.json` and
 *    `onnx/model_int8.onnx`, e.g. the PoC's `models/mmbert-small-intent`. Never downloaded into.
 *  - the download into `<userData>/overlay/router/<id>/`, which only works once the manifest says
 *    `hosted: true` (it is a placeholder today, see the note in `router-model.json`).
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

export function routerModelDir(userDataDir: string, env: NodeJS.ProcessEnv = process.env): string {
  return env.ORBIT_ROUTER_MODEL_DIR || path.join(userDataDir, 'overlay', 'router', manifest.id)
}

/** Is every file there? Dev override: presence only. Downloaded copy: exact pinned size. */
export function routerModelInstalled(userDataDir: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const dir = routerModelDir(userDataDir, env)
  const override = Boolean(env.ORBIT_ROUTER_MODEL_DIR)
  return manifest.files.every((file) => {
    try {
      const size = fs.statSync(path.join(dir, file.path)).size
      return override ? size > 0 : size === file.bytes
    } catch {
      return false
    }
  })
}

/** Downloads what is missing and returns the folder. Refuses while the manifest is a placeholder. */
export async function downloadRouterModel(userDataDir: string, options: RouterDownloadOptions = {}): Promise<string> {
  const dir = routerModelDir(userDataDir)
  if (routerModelInstalled(userDataDir)) return dir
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
  await fsp.rm(path.join(userDataDir, 'overlay', 'router', manifest.id), { recursive: true, force: true })
}
