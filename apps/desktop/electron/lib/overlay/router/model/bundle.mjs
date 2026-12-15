/**
 * Build-time half of the router model delivery: copies the model into `resources/router-model`,
 * which electron-builder packs as `extraResources` (see electron-builder.json5). Plain `.mjs` so the
 * build script (`scripts/bundle-router-model.mjs`) and the tests share one implementation.
 *
 * The source is a clearly named config value (`scripts/router-model-source.json` -> `source`, or the
 * `ORBIT_ROUTER_MODEL_SOURCE` environment variable): a local folder or an http(s) base URL that
 * serves `<path>` for every file of the manifest. Every file is checked against the size and sha256
 * pinned in `router-model.json` before it is allowed into the build. Nothing is ever uploaded.
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'

/** Folder name inside `process.resourcesPath` (and inside `resources/` at build time). */
export const ROUTER_BUNDLE_DIR = 'router-model'
/** Written next to the files; the app trusts the bundle only when this matches what is on disk. */
export const ROUTER_BUNDLE_META = 'router-model.bundle.json'

/** Thrown when a strict build cannot produce the bundle. The message is meant for the person building. */
export class RouterBundleError extends Error {}

export async function sha256File(file) {
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

/** Does `file` match the pinned size and sha256? Returns a reason when it does not. */
export async function checkFile(file, spec) {
  let size
  try {
    size = fs.statSync(file).size
  } catch {
    return { ok: false, reason: 'missing' }
  }
  if (size !== spec.bytes) return { ok: false, reason: `size ${size} != pinned ${spec.bytes}` }
  const actual = await sha256File(file)
  if (actual !== spec.sha256) return { ok: false, reason: `sha256 ${actual} != pinned ${spec.sha256}` }
  return { ok: true }
}

/** The configured source, or null: the environment wins over the file. */
export function resolveSource(sourceConfig, env = process.env) {
  const value = (env.ORBIT_ROUTER_MODEL_SOURCE || sourceConfig?.source || '').trim()
  return value || null
}

const isUrl = (source) => /^https?:\/\//i.test(source)

async function fetchTo(url, target, fetchImpl) {
  const res = await fetchImpl(url, { redirect: 'follow' })
  if (!res.ok || !res.body) throw new RouterBundleError(`download of ${url} failed (${res.status})`)
  await fsp.mkdir(path.dirname(target), { recursive: true })
  const handle = await fsp.open(target, 'w')
  try {
    for await (const chunk of res.body) await handle.write(chunk)
  } finally {
    await handle.close()
  }
}

/**
 * Puts the model files into `dest`.
 *
 * - `soft` (development builds): a missing source or unpinned checksum logs a loud warning and returns
 *   `{ status: 'skipped' }`, so `npm run dev` keeps working. The packaged app then has no bundled model.
 * - strict (release builds): the same problems throw a `RouterBundleError`, so the build fails
 *   instead of shipping an Orbit whose instant commands silently lack their model.
 */
export async function bundleRouterModel({ manifest, sourceConfig, env = process.env, dest, soft = false, fetchImpl = fetch, log = console.log }) {
  const problem = (message) => {
    if (!soft) throw new RouterBundleError(message)
    log(`\n⚠⚠⚠ router model NOT bundled: ${message}\n⚠⚠⚠ This build has no bundled Overlay router model (the app falls back to a download, or to rules only).\n`)
    return { status: 'skipped', reason: message }
  }

  const unpinned = manifest.files.filter((file) => !/^[0-9a-f]{64}$/.test(file.sha256 ?? ''))
  if (unpinned.length) {
    return problem(
      `router-model.json has no sha256 for ${unpinned.map((f) => f.path).join(', ')}. ` +
        'Compute them with `node scripts/bundle-router-model.mjs --print-checksums <folder>` and pin them (and the sizes).',
    )
  }
  const source = resolveSource(sourceConfig)
  if (!source) {
    return problem(
      'no model source configured. Set "source" in scripts/router-model-source.json (a local folder or an http(s) base URL) ' +
        'or export ORBIT_ROUTER_MODEL_SOURCE. See docs/overlay-router-model.md.',
    )
  }

  // Already there with the same bytes: leave it alone (keeps the differential update small).
  let allThere = true
  for (const file of manifest.files) if (!(await checkFile(path.join(dest, file.path), file)).ok) allThere = false

  if (!allThere) {
    const staging = `${dest}.staging`
    await fsp.rm(staging, { recursive: true, force: true })
    for (const file of manifest.files) {
      const target = path.join(staging, file.path)
      if (isUrl(source)) await fetchTo(`${source.replace(/\/+$/, '')}/${file.path}`, target, fetchImpl)
      else {
        const from = path.join(source, file.path)
        if (!fs.existsSync(from)) {
          await fsp.rm(staging, { recursive: true, force: true })
          return problem(`${from} does not exist (source ${source}).`)
        }
        await fsp.mkdir(path.dirname(target), { recursive: true })
        await fsp.copyFile(from, target)
      }
      const verdict = await checkFile(target, file)
      if (!verdict.ok) {
        await fsp.rm(staging, { recursive: true, force: true })
        // A checksum mismatch is never softened: those bytes are not the pinned model.
        throw new RouterBundleError(`${file.path} from ${source} does not match router-model.json (${verdict.reason}).`)
      }
    }
    await fsp.rm(dest, { recursive: true, force: true })
    await fsp.mkdir(path.dirname(dest), { recursive: true })
    await fsp.rename(staging, dest)
  }

  const meta = {
    id: manifest.id,
    temperature: manifest.temperature,
    threshold: manifest.threshold,
    maxTokens: manifest.maxTokens,
    files: manifest.files.map(({ path: p, bytes, sha256 }) => ({ path: p, bytes, sha256 })),
  }
  await fsp.writeFile(path.join(dest, ROUTER_BUNDLE_META), `${JSON.stringify(meta, null, 2)}\n`)
  const total = manifest.files.reduce((sum, f) => sum + f.bytes, 0)
  log(`router model: ${(total / 1e6).toFixed(0)} MB ${allThere ? 'already' : 'copied'} in ${dest}`)
  return { status: allThere ? 'unchanged' : 'bundled', bytes: total }
}

/** For pinning: the size and sha256 of every manifest file found in `dir`. */
export async function printChecksums(manifest, dir, log = console.log) {
  const out = []
  for (const file of manifest.files) {
    const full = path.join(dir, file.path)
    if (!fs.existsSync(full)) throw new RouterBundleError(`${full} does not exist`)
    out.push({ path: file.path, bytes: fs.statSync(full).size, sha256: await sha256File(full) })
  }
  log(JSON.stringify(out, null, 2))
  return out
}
