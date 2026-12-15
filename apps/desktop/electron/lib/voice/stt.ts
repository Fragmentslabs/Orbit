/**
 * Voice dictation (STT) in the MAIN process — the public facade.
 *
 * Two engines, both local and cloudless:
 *   - **parakeet**: sherpa-onnx (N-API addon, runs in Electron without a rebuild), CPU,
 *     Silero VAD slicing the audio for live text — the Windows and
 *     Linux candidate (see `parakeet.ts`);
 *   - **whisper**: whisper.cpp as a HELPER PROCESS `whisper-server`, ggml models
 *     downloaded on demand, explicit greedy decoding (see `whisper.ts`).
 *
 * The renderer sends audio at 16 kHz mono PCM16; both engines work at 16 kHz,
 * so on the common path NOTHING is resampled. `StreamResampler` only comes in if the rate
 * arrives different — should the engine ever require another rate.
 *
 * `STT_MODELS` is also the source of the core's catalog (`manifest.ts` joins this
 * list with the TTS one), which is why each entry follows `VoiceModelInfo` to the letter: `bytes`
 * is the exact download size and `url` points at the file directly.
 */

import { randomUUID } from 'node:crypto'
import type { VoiceEngineId, VoiceEngineStatus, VoiceModelInfo } from '@shared/voice'
import os from 'node:os'
import { getAppSettings } from '../app-settings'
import { detectMachine } from '../machine'
import { sttMemoryPolicy, type SttMemoryPolicy } from './memory-policy'
import { getSttModel, STT_MODEL_DEFS, sttFilesOf } from './catalog'
import { ensureParakeetPrepared, fileComplete, isParakeetReady } from './models-store'
import { cohereEngine } from './cohere'
import { parakeetEngine } from './parakeet'
import { whisperAutoModelId, whisperEngine } from './whisper'
import { pcm16ToFloat32, samplesToMs, STT_SAMPLE_RATE, StreamResampler } from './audio'
import type { SttEngine, SttHandle, SttSegment } from './engine'

/**
 * Declarative catalog of the dictation models: id, engine, label, bytes, URL and
 * languages. Nothing is downloaded here — the download is on demand (`download.ts`) and
 * the installation state comes out of `sttEngineStatus()`.
 */
export const STT_MODELS: VoiceModelInfo[] = STT_MODEL_DEFS.map((m) => ({
  id: m.id,
  kind: 'stt',
  engine: m.engine,
  label: m.label,
  bytes: m.bytes,
  url: m.url,
  // A single-file model publishes its hash here; a multi-file one has one per file (see the catalog).
  sha256: m.files.length === 1 ? m.files[0].sha256 : undefined,
  files: sttFilesOf(m),
  langs: m.langs,
  prepare: m.prepare,
}))

const ENGINES: Record<VoiceEngineId, SttEngine> = {
  cohere: cohereEngine,
  parakeet: parakeetEngine,
  whisper: whisperEngine,
}

/**
 * The model is USABLE by the engine right now — it is the answer `voice:status`
 * publishes as `installed`. For Parakeet it is its four files with the
 * Silero VAD present; for whisper it is the complete file.
 */
export function sttModelInstalled(modelId: string): boolean {
  const def = getSttModel(modelId)
  if (!def) return false
  if (def.prepare) return isParakeetReady(def.id)
  return fileComplete(def)
}

/**
 * Makes an already downloaded model ready for use (fetches the Silero VAD for Parakeet).
 * Idempotent: a ready model resolves at once, without touching the files.
 * The core's download calls this as soon as it finishes; the engine also calls it on
 * first use, so the preparation never depends on a single path.
 */
export async function prepareSttModel(modelId: string): Promise<void> {
  const def = getSttModel(modelId)
  if (def?.prepare) await ensureParakeetPrepared(def.id)
}

/**
 * Warms up a dictation engine IN THE BACKGROUND — the user's first session does not
 * pay for loading the model (in Parakeet, hundreds of MB in the ONNX Runtime).
 *
 * It never rejects: the error, if any, shows up in the engine's `status()`. Idempotent,
 * so it can be fired carelessly — the microphone button calls it every time it
 * shows up and the end of a download calls it on its own.
 */
export async function warmSttModel(modelId?: string | null, engine?: string, threads?: number): Promise<void> {
  const def = modelId ? getSttModel(modelId) : null
  // An id that is not a dictation one (a speech model, for instance) warms nothing up.
  if (modelId && !def) return
  const engineId = (def?.engine ?? engine) as VoiceEngineId | undefined
  if (!sttPreloadEnabled(engineId)) return
  const impl = engineId ? ENGINES[engineId] : undefined
  await impl?.warm?.(modelId ?? null, threads)
  scheduleRelease()
}

/** RAM available right now, in GB (`null` when the system cannot say). */
function freeMemoryGb(): number | null {
  // Electron's own number counts what the system can hand out (free + reclaimable), which is
  // what matters; `os.freemem()` on macOS only counts never-used pages and always looks tiny.
  const info = (process as { getSystemMemoryInfo?: () => { free?: number } }).getSystemMemoryInfo?.()
  const kb = info?.free
  if (typeof kb === 'number' && kb > 0) return kb / 1024 ** 2
  const bytes = os.freemem()
  return bytes > 0 ? bytes / 1024 ** 3 : null
}

/**
 * What to do with the model's memory, from THIS machine and THIS moment (see
 * `memory-policy.ts`): there is no preference to flip — the person only wants dictation to be
 * fast without the app hogging RAM, and the system can tell which trade is affordable.
 */
export function currentSttMemoryPolicy(engine?: string): SttMemoryPolicy {
  const settings = getAppSettings() as { voice?: { stt?: { memory?: unknown } } } | null
  const memory = settings?.voice?.stt?.memory
  const mode = memory === 'keep' || memory === 'ondemand' ? memory : 'auto'
  const totalMemGb = detectMachine().totalMemGb
  const freeMemGb = freeMemoryGb()
  const policy = sttMemoryPolicy({ totalMemGb, freeMemGb, engine, mode })
  logPolicyDecision(policy, { totalMemGb, freeMemGb, engine, mode })
  return policy
}

let lastLoggedDecision = ''

/**
 * Logs what the policy decided, but only when it changes — it runs on every warm request, and a
 * line per hover would drown the log. This is what lets the thresholds be tuned from real use.
 */
function logPolicyDecision(
  policy: SttMemoryPolicy,
  input: { totalMemGb: number; freeMemGb: number | null; engine?: string; mode: string },
): void {
  const key = `${policy.tier}:${policy.preload}:${input.engine ?? ''}`
  if (key === lastLoggedDecision) return
  lastLoggedDecision = key
  const free = input.freeMemGb === null ? 'unknown' : `${input.freeMemGb.toFixed(1)} GB`
  const idle = Number.isFinite(policy.idleReleaseMs) ? `${Math.round(policy.idleReleaseMs / 1000)} s` : 'never'
  console.info(
    `[voice:stt] memory policy: ${policy.tier} (mode ${input.mode}, ${input.engine ?? 'engine ?'}) — ` +
      `total ${input.totalMemGb} GB, free ${free} → preload ${policy.preload}, release after ${idle}`,
  )
}

/**
 * May the model be loaded ahead of the first dictation? Dictation turned off never
 * preloads: no caller (the button, the end of a download) should pin the model in the memory of
 * whoever turned voice off. Otherwise the machine decides.
 */
export function sttPreloadEnabled(engine?: string): boolean {
  const settings = getAppSettings() as { voice?: { stt?: { enabled?: unknown } } } | null
  if (settings?.voice?.stt?.enabled === false) return false
  return currentSttMemoryPolicy(engine).preload
}

let idleTimer: ReturnType<typeof setTimeout> | null = null

/**
 * Releases NOW what the engines loaded, without waiting for the idle cycle. It is what
 * toggling the preload preference fires: turning preload off gives the
 * RAM back right away, instead of in five minutes.
 *
 * With an open session the model is in use: it does not release it mid-session, it postpones.
 */
export function releaseSttModels(): void {
  if (idleTimer) {
    clearTimeout(idleTimer)
    idleTimer = null
  }
  if (sessions.size > 0) {
    scheduleRelease()
    return
  }
  for (const engine of Object.values(ENGINES)) {
    try {
      engine.release?.()
    } catch {
      // releasing is best-effort: it never takes the main down
    }
  }
}

/**
 * Marks dictation activity and (re)schedules the release: after the idle time with no
 * open session, what was loaded is released — in Parakeet that is hundreds of MB
 * resident. A session in progress postpones the release.
 */
function scheduleRelease(): void {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = null
  const { idleReleaseMs } = currentSttMemoryPolicy()
  // "Keep in memory": nothing to schedule — the model stays until the app or the engine changes.
  if (!Number.isFinite(idleReleaseMs)) return
  idleTimer = setTimeout(() => {
    idleTimer = null
    releaseSttModels()
  }, idleReleaseMs)
  idleTimer.unref?.()
}

/** State of each engine so the UI can build the selectors and the download button. */
export async function sttEngineStatus(): Promise<VoiceEngineStatus[]> {
  const statuses = await Promise.all([cohereEngine.status(), parakeetEngine.status(), whisperEngine.status()])
  return statuses.map((s) => ({
    engine: s.engine,
    installed: s.installed,
    available: s.available,
    // "Downloaded" is the file on disk (for Parakeet, the .tar.bz2 itself): the
    // engine may not have extracted the package — and the UI needs to know that so it
    // does not call "not downloaded" what is already there.
    downloaded: STT_MODEL_DEFS.some((m) => m.engine === s.engine && fileComplete(m)),
    reason: s.reason,
    autoModelId: s.engine === 'whisper' ? whisperAutoModelId() : ENGINES[s.engine].defaultModelId,
  }))
}

/** Open dictation session (the engine and the audio live in the main). */
export interface SttSession {
  id: string
}

interface ActiveSession {
  id: string
  engineId: VoiceEngineId
  handle: SttHandle
  /** Resampler only when the input rate differs from 16 kHz. */
  resampler: StreamResampler | null
  inputSamples: number
  inputRate: number
  startedAt: number
}

const sessions = new Map<string, ActiveSession>()

/** Shape of the start input (the public API declares it inline). */
interface StartSttInput {
  engine: VoiceEngineId
  modelId?: string | null
  language?: string
  /** Rate of the audio the renderer will send (16 kHz on the default capture). */
  sampleRate: number
  threads?: number
  /** Ask for live text while the speech happens. */
  live: boolean
  /** Ask for the segments with timing (file transcription); 'words' = per word. */
  timestamps?: boolean | 'words'
}

/**
 * Opens a dictation session. It only resolves when the model is loaded and ready
 * (Parakeet extracts the package and warms the ONNX Runtime; whisper waits for the
 * server's `/health`): a preparation error comes out here, not in the middle of the speech.
 */
export async function startSttSession(
  input: StartSttInput,
  onPartial: (text: string) => void,
): Promise<SttSession> {
  const engine = ENGINES[input.engine]
  if (!engine) throw new Error(`motor de ditado desconhecido: ${String(input.engine)}`)

  const rate = input.sampleRate > 0 ? input.sampleRate : STT_SAMPLE_RATE
  const partial = (text: string): void => {
    try {
      onPartial(text)
    } catch {
      // the callback belongs to the caller; an error in it cannot take the engine down
    }
  }

  const handle = await engine.start(
    {
      modelId: input.modelId ?? null,
      language: input.language || 'pt',
      threads: input.threads,
      live: Boolean(input.live),
      timestamps: input.timestamps || false,
    },
    partial,
  )

  const id = randomUUID()
  sessions.set(id, {
    id,
    engineId: engine.id,
    handle,
    resampler: rate === STT_SAMPLE_RATE ? null : new StreamResampler(rate, STT_SAMPLE_RATE),
    inputSamples: 0,
    inputRate: rate,
    startedAt: Date.now(),
  })
  // An open session is activity: the model cannot be released while it lasts.
  scheduleRelease()
  return { id }
}

/**
 * Capture audio: PCM16LE mono at the rate declared in start.
 *
 * It is `void` on purpose — the audio path is hot and cannot wait; a
 * session already closed simply discards the chunk.
 */
export function pushSttAudio(id: string, pcm: Buffer): void {
  const s = sessions.get(id)
  if (!s) return
  const floats = pcm16ToFloat32(pcm)
  s.inputSamples += floats.length
  s.handle.pushAudio(s.resampler ? s.resampler.push(floats) : floats)
}

/** Closes the session and returns the final text, the audio duration and the time spent. */
export async function stopSttSession(
  id: string,
): Promise<{ text: string; audioMs: number; ms: number; segments?: SttSegment[] }> {
  const s = sessions.get(id)
  if (!s) throw new Error(`dictation session does not exist: ${id}`)
  sessions.delete(id)
  const t0 = Date.now()
  const result = await s.handle.stop()
  // The end of a session is activity: the idle-release count restarts here.
  scheduleRelease()
  return {
    text: result.text,
    audioMs: samplesToMs(s.inputSamples, s.inputRate),
    ms: Date.now() - t0,
    segments: result.segments,
  }
}

/** Aborts the session without transcribing (the user pressed Esc, the window closed…). */
export async function cancelSttSession(id: string): Promise<void> {
  const s = sessions.get(id)
  if (!s) return
  sessions.delete(id)
  await s.handle.cancel()
  scheduleRelease()
}
