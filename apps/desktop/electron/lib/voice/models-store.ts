/**
 * Where the dictation models live on disk — and what the engine needs to be
 * ready before opening a session.
 *
 * The DOWNLOAD does not live here: the core's `./download.ts` is what downloads (resumption,
 * progress, sha256), and it already existed when this engine was written. This module
 * only AGREES with it on the layout and checks what arrived:
 *
 *   <userData>/voice/models/<id>/<file>             # whisper: one ggml file (the core's download)
 *   <userData>/voice/models/<id>/model/<file>       # Parakeet: its four files (the core's download)
 *   <userData>/voice/models/silero_vad.onnx         # Parakeet VAD (by this engine)
 *
 * The "installed" check repeats the downloader's rule (EXACT file size),
 * so the two views never disagree.
 *
 * Why not import `./download.ts` or `./manifest.ts` from here: `manifest.ts`
 * imports `./stt.ts` and reads `STT_MODELS` at the top of the module. Since `stt.ts` imports
 * the engines, an import of these files here would close a cycle in which the
 * manifest may evaluate before `STT_MODELS` exists (TDZ ReferenceError,
 * depending on which one comes in first). The few path functions were
 * repeated on purpose — they are trivial and the cycle would be worse.
 */

import { app } from 'electron'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import {
  getSttModel,
  modelsForEngine,
  PARAKEET_SUBDIR,
  SILERO_VAD_BYTES,
  SILERO_VAD_FILE,
  SILERO_VAD_SHA256,
  SILERO_VAD_URL,
  type SttModelDef,
} from './catalog'
import { sha256OfFile } from '../model-pinning'

export const PARAKEET_ID = 'parakeet-tdt-0.6b-v3'

/** Root of the voice data: `<userData>/voice`. */
export function voiceDir(): string {
  return path.join(app.getPath('userData'), 'voice')
}

/** Root of the models: `<userData>/voice/models` (same path as the core). */
export function modelsDir(): string {
  return path.join(voiceDir(), 'models')
}

/** Folder of a model — it is the one that disappears when the model is removed. */
export function modelDirFor(id: string): string {
  return path.join(modelsDir(), id)
}

/** Path of one file of a model, from its catalog path (relative to the model folder). */
export function modelFilePath(def: SttModelDef, relative: string): string {
  return path.join(modelDirFor(def.id), ...relative.split('/'))
}

/** Path of the downloaded file of a single-file model (a whisper `ggml-*.bin`). */
export function modelFileFor(def: SttModelDef): string {
  return modelFilePath(def, def.files[0].path)
}

/** Where the Parakeet files live. */
export function parakeetFilesDir(id: string = PARAKEET_ID): string {
  return path.join(modelDirFor(id), PARAKEET_SUBDIR)
}

/** Path of the Silero VAD (shared among Parakeet models). */
export function sileroVadPath(): string {
  return path.join(modelsDir(), SILERO_VAD_FILE)
}

/**
 * `whisper-server` that ships with the app (scripts/build-whisper-server.mjs): in
 * `Resources/whisper` when packaged, in `resources/whisper/<platform>-<arch>`
 * in dev. `null` when the environment does not say where the app is (tests).
 */
export function bundledWhisperServerPath(): string | null {
  const exe = process.platform === 'win32' ? 'whisper-server.exe' : 'whisper-server'
  if (app.isPackaged) return path.join(process.resourcesPath, 'whisper', exe)
  const appPath = typeof app.getAppPath === 'function' ? app.getAppPath() : null
  if (!appPath) return null
  return path.join(appPath, 'resources', 'whisper', `${process.platform}-${process.arch}`, exe)
}

/** Path of the optional `whisper-server` binary placed by the user. */
export function localWhisperServerPath(): string {
  return path.join(voiceDir(), 'whisper', process.platform === 'win32' ? 'whisper-server.exe' : 'whisper-server')
}

function sizeOf(file: string): number {
  try {
    return fs.statSync(file).size
  } catch {
    return 0
  }
}

/** Every file of the model downloaded in full (same rule as the core downloader). */
export function fileComplete(def: SttModelDef): boolean {
  return def.files.every((file) => sizeOf(modelFilePath(def, file.path)) === file.bytes)
}

/** A whisper model is ready for the server to load. */
export function isWhisperModelInstalled(id: string): boolean {
  const def = getSttModel(id)
  if (!def || def.engine !== 'whisper') return false
  return fileComplete(def)
}

/** Ids of the whisper models already downloaded, in catalog order. */
export function whisperInstalledIds(): string[] {
  return modelsForEngine('whisper')
    .filter((def) => fileComplete(def))
    .map((def) => def.id)
}

/** The four Parakeet files are on disk (downloaded by the core downloader). */
export function parakeetFilesComplete(): boolean {
  const def = getSttModel(PARAKEET_ID)
  return Boolean(def && fileComplete(def))
}

/** The files of a sherpa model (Parakeet, Cohere) and the VAD are present — it can transcribe now. */
export function isParakeetReady(id: string = PARAKEET_ID): boolean {
  const def = getSttModel(id)
  if (!def || !fileComplete(def)) return false
  return sizeOf(sileroVadPath()) === SILERO_VAD_BYTES
}

// ---------------------------------------------------------------------------
// Parakeet preparation (the Silero VAD)
// ---------------------------------------------------------------------------

async function fetchFile(url: string, dest: string): Promise<void> {
  await fsp.mkdir(path.dirname(dest), { recursive: true })
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok || !res.body) throw new Error(`${url} answered HTTP ${res.status}`)
  const out = fs.createWriteStream(`${dest}.part`)
  try {
    // `getReader()` and not `for await`: the `ReadableStream` exposed by `fetch`'s
    // type (lib DOM) does not declare `Symbol.asyncIterator` — only Node's does.
    const reader = res.body.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value?.byteLength) continue
      if (!out.write(Buffer.from(value))) await new Promise((r) => out.once('drain', r))
    }
    await new Promise<void>((resolve, reject) => {
      out.end((err?: Error | null) => (err ? reject(err) : resolve()))
    })
    // Size and hash BEFORE the file gets its final name: a republished asset must not
    // be promoted to "installed".
    if (sizeOf(`${dest}.part`) !== SILERO_VAD_BYTES) {
      throw new Error(`the Silero VAD downloaded with the wrong size (${sizeOf(`${dest}.part`)} of ${SILERO_VAD_BYTES} bytes)`)
    }
    if ((await sha256OfFile(`${dest}.part`)) !== SILERO_VAD_SHA256) {
      throw new Error('corrupted file: silero_vad.onnx (sha256 mismatch — the origin published a different file)')
    }
    await fsp.rename(`${dest}.part`, dest)
  } catch (err) {
    out.destroy()
    await fsp.rm(`${dest}.part`, { force: true }).catch(() => {})
    throw err
  }
}

/** Downloads the Silero VAD (~629 KiB) if it is not on disk yet. */
export async function ensureSileroVad(): Promise<string> {
  const dest = sileroVadPath()
  if (sizeOf(dest) === SILERO_VAD_BYTES) return dest
  await fetchFile(SILERO_VAD_URL, dest)
  return dest
}

/**
 * What the old release of the app left behind: the 487 MB `.tar.bz2` and its extraction
 * folder. The catalog no longer uses them (the files are downloaded one by one from a pinned
 * commit), so they would just sit on the disk.
 */
async function removeLegacyParakeetPackage(): Promise<void> {
  const dir = modelDirFor(PARAKEET_ID)
  await fsp.rm(path.join(dir, 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2'), { force: true }).catch(() => {})
  await fsp.rm(path.join(dir, 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2.part'), { force: true }).catch(() => {})
  await fsp.rm(path.join(dir, '.extract'), { recursive: true, force: true }).catch(() => {})
}

const prepareInFlight = new Map<string, Promise<void>>()

// ---------------------------------------------------------------------------
// Preparation phase (`voice:status` publishes this; see `./status.ts`)
// ---------------------------------------------------------------------------

/** Phase of the Parakeet preparation. */
export type PreparePhase = 'idle' | 'preparing' | 'error'

let preparePhase: PreparePhase = 'idle'
let prepareError: string | null = null
const prepareListeners = new Set<(phase: PreparePhase, error: string | null) => void>()

/** Current preparation phase (`idle` when there is none in progress). */
export function parakeetPreparePhase(): { phase: PreparePhase; error: string | null } {
  return { phase: preparePhase, error: prepareError }
}

/**
 * Notifies on EVERY preparation phase change (start, end, error). It is through here that
 * the core emits `voice:status-changed` even when the preparation is triggered on
 * first use (inside the engine), and not only right after the download.
 */
export function onParakeetPreparePhaseChange(
  listener: (phase: PreparePhase, error: string | null) => void,
): () => void {
  prepareListeners.add(listener)
  return () => {
    prepareListeners.delete(listener)
  }
}

function setPreparePhase(phase: PreparePhase, error: string | null = null): void {
  preparePhase = phase
  prepareError = error
  for (const listener of prepareListeners) {
    try {
      listener(phase, error)
    } catch {
      // a faulty listener cannot take the preparation down
    }
  }
}

/**
 * Makes the downloaded Parakeet usable: fetches the Silero VAD (the four model files already
 * come complete from the core downloader — there is nothing to extract any more).
 *
 * "Downloaded" never presents itself as "ready": until the VAD is on disk the state is
 * `downloaded` or `preparing`, and that is what `voice:status` publishes.
 */
export function ensureParakeetPrepared(id: string = PARAKEET_ID): Promise<void> {
  if (isParakeetReady(id)) return Promise.resolve()
  const pending = prepareInFlight.get(id)
  if (pending) return pending

  const def = getSttModel(id)
  if (!def) return Promise.reject(new Error(`the model "${id}" is not in the catalog`))

  const run = (async () => {
    if (!fileComplete(def)) {
      throw new Error(`the model files have not been downloaded yet (${def.bytes} bytes at <userData>/voice/models/${id})`)
    }
    setPreparePhase('preparing')
    try {
      if (id === PARAKEET_ID) await removeLegacyParakeetPackage()
      await ensureSileroVad()
    } catch (err) {
      setPreparePhase('error', (err as Error).message ?? String(err))
      throw err
    }
    setPreparePhase('idle')
  })().finally(() => {
    prepareInFlight.delete(id)
  })
  prepareInFlight.set(id, run)

  return run
}
