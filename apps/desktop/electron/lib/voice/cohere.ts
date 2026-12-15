/**
 * Cohere Transcribe 2.0 nano dictation engine, run by transcribe.cpp (`transcribe-cpp`, MIT).
 *
 * The model is a Q8_0 GGUF (528 MB) loaded through the library's Node binding (koffi FFI over
 * prebuilt natives: Metal on Apple silicon, Vulkan/CPU on Windows and Linux). The audio is
 * sliced with the same Silero VAD Parakeet uses (`sherpa-onnx-node`), so the preparation step
 * (fetching the VAD) is shared with it.
 *
 * What differs from `parakeet.ts` on purpose:
 *   - the model DETECTS the language when none is given ("auto"); a language outside its 14 is
 *     never forced on it, it goes back to auto-detection;
 *   - it is an autoregressive decoder, so the "re-transcribe the open segment every half second"
 *     trick of Parakeet would burn the CPU: the live text here is the CONFIRMED segments only,
 *     each one transcribed once when the VAD closes it (a pause of ~0.5 s);
 *   - word timings come from the model's own CTC head when `timestamps: 'words'` is asked.
 *
 * One model is loaded at a time and every decoding goes through a single queue.
 */

import { createRequire } from 'node:module'
import { ensureParakeetPrepared, fileComplete, isParakeetReady, modelFileFor, modelsDir, sileroVadPath } from './models-store'
import { collectGarbageSoon } from '../gc'
import { COHERE_MODEL_ID, getSttModel, SILERO_VAD_URL } from './catalog'
import { SampleBuffer, samplesToMs, STT_SAMPLE_RATE } from './audio'
import type { SttEngine, SttEngineStatus, SttHandle, SttSegment, SttStartInput, SttWord } from './engine'

/** The slice of the `transcribe-cpp` binding this engine uses (the package is ESM-only). */
interface TranscribeResult {
  text: string
  language: string
  words: Array<{ text: string; t0Ms: number; t1Ms: number }>
}
interface TranscribeModelLike {
  transcribe(pcm: Float32Array, options?: { language?: string; timestamps?: string }): Promise<TranscribeResult>
  dispose(): void
}
interface TranscribeModule {
  TranscribeModel: { load(file: string, options?: { backend?: string }): Promise<TranscribeModelLike> }
}

interface SherpaSpeechSegment {
  start: number
  samples: Float32Array
}
interface SherpaVad {
  acceptWaveform(samples: Float32Array): void
  isEmpty(): boolean
  front(enableExternalBuffer?: boolean): SherpaSpeechSegment
  pop(): void
  flush(): void
}
interface SherpaModule {
  Vad: new (config: Record<string, unknown>, bufferSizeInSeconds: number) => SherpaVad
}

// The VAD comes from the sherpa-onnx addon (the same one Parakeet uses).
const _require = createRequire(import.meta.url)
let sherpa: SherpaModule | null = null
let loadError: string | null = null
try {
  sherpa = _require('sherpa-onnx-node') as SherpaModule
} catch (err) {
  loadError = err instanceof Error ? err.message : String(err)
}

const TRANSCRIBE_PACKAGE: string = 'transcribe-cpp'
let transcribeLib: Promise<TranscribeModule> | null = null
let transcribeLoadError: string | null = null
function loadTranscribeLib(): Promise<TranscribeModule> {
  if (!transcribeLib) {
    // The specifier is a variable on purpose: the bundler must leave this ESM package (and its
    // prebuilt natives, unpacked from the asar) to be resolved at runtime from node_modules.
    transcribeLib = (import(/* @vite-ignore */ TRANSCRIBE_PACKAGE) as Promise<TranscribeModule>).then(
      (mod) => {
        transcribeLoadError = null
        return mod
      },
      (err: unknown) => {
        transcribeLoadError = err instanceof Error ? err.message : String(err)
        transcribeLib = null
        throw err
      },
    )
  }
  return transcribeLib
}

const RATE = STT_SAMPLE_RATE
const ENGINE_ID = 'cohere'
const ENGINE_LABEL = 'Cohere Transcribe 2.0 nano (transcribe.cpp)'

const VAD_WINDOW = 512
const SEG_PREROLL = Math.round(RATE * 0.4)
const SEG_POSTROLL = Math.round(RATE * 0.25)
const STOP_TIMEOUT_MS = 60_000

function filesComplete(): boolean {
  const def = getSttModel(COHERE_MODEL_ID)
  return Boolean(def && fileComplete(def))
}

/**
 * The language hint for the model: its own code when it is one of the 14, otherwise `undefined`
 * (auto-detection) — a language outside the list is never forced on it.
 */
export function resolveCohereLanguage(language: string | null | undefined): string | undefined {
  const def = getSttModel(COHERE_MODEL_ID)
  const code = (language || '').toLowerCase().split('-')[0]
  return def && code && code !== 'auto' && def.langs.includes(code) ? code : undefined
}

// ---------------------------------------------------------------------------
// Model: one loaded at a time, with a single decoding queue
// ---------------------------------------------------------------------------

interface ModelEntry {
  promise: Promise<TranscribeModelLike>
  loadMs: number | null
  error: string | null
}

let modelEntry: ModelEntry | null = null
let decodeChain: Promise<unknown> = Promise.resolve()

function withModel<T>(fn: () => Promise<T>): Promise<T> {
  const run = decodeChain.then(fn, fn)
  decodeChain = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

function loadModel(): Promise<TranscribeModelLike> {
  if (modelEntry && !modelEntry.error) return modelEntry.promise
  const def = getSttModel(COHERE_MODEL_ID)
  if (!def) return Promise.reject(new Error('the Cohere model is not in the catalog'))
  const t0 = Date.now()
  const promise = (async () => {
    const lib = await loadTranscribeLib()
    const model = await lib.TranscribeModel.load(modelFileFor(def))
    // The 1st inference initialises the backend: paid here, not in the user's speech.
    await model.transcribe(new Float32Array(RATE), { language: 'en' })
    return model
  })()
  const entry: ModelEntry = { promise, loadMs: null, error: null }
  promise.then(
    () => {
      entry.loadMs = Date.now() - t0
    },
    (err: unknown) => {
      entry.error = err instanceof Error ? err.message : String(err)
    },
  )
  modelEntry = entry
  return promise
}

/** Loads the model ahead of the first session, silently (an error shows up in `status()`). */
async function warm(modelId?: string | null): Promise<void> {
  if (modelId && modelId !== COHERE_MODEL_ID) return
  try {
    await ensureParakeetPrepared(COHERE_MODEL_ID)
    await loadModel()
  } catch {
    // the reason is already in `status()`
  }
}

/** Drops the loaded model: its memory only comes back when it is disposed. */
function release(): void {
  const entry = modelEntry
  if (!entry) return
  modelEntry = null
  void entry.promise.then(
    (model) => {
      try {
        model.dispose()
      } catch {
        // already gone
      }
      collectGarbageSoon()
    },
    () => undefined,
  )
}

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------

interface CohereSession {
  /** `undefined` = the model detects the language. */
  language: string | undefined
  words: boolean
  onPartial: (text: string) => void
  live: boolean
  vad: SherpaVad
  buffer: SampleBuffer
  leftover: Float32Array
  commitPos: number
  confirmed: string[]
  lastPublished: string
  chain: Promise<unknown>
  stopping: boolean
  cancelled: boolean
  segments: number
  timed: SttSegment[]
}

function enqueue(s: CohereSession, fn: () => Promise<void>): Promise<void> {
  const run = s.chain.then(fn, fn)
  s.chain = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

async function decode(s: CohereSession, samples: Float32Array): Promise<TranscribeResult> {
  const model = await loadModel()
  return withModel(() => model.transcribe(samples, { language: s.language, ...(s.words ? { timestamps: 'word' } : {}) }))
}

/** Words of one decoded segment, moved to their position in the session audio. */
function wordsOf(result: TranscribeResult, offsetMs: number): SttWord[] {
  return (result.words ?? [])
    .filter((w) => w.text.trim())
    .map((w) => ({ startMs: Math.round(offsetMs + w.t0Ms), endMs: Math.round(offsetMs + w.t1Ms), text: w.text.trim() }))
}

function publish(s: CohereSession): void {
  if (!s.live) return
  const text = s.confirmed.filter(Boolean).join(' ').trim()
  if (text === s.lastPublished) return
  s.lastPublished = text
  try {
    s.onPartial(text)
  } catch {
    // the callback belongs to the caller; an error in it cannot take the session down
  }
}

/** Transcribes `[from, end)` of the session audio once and confirms it. */
function transcribeRange(s: CohereSession, from: number, end: number): void {
  const samples = s.buffer.slice(from, end)
  void enqueue(s, async () => {
    const result = await decode(s, samples)
    const text = String(result.text || '').trim()
    if (s.cancelled) return
    if (text) {
      const words = s.words ? wordsOf(result, samplesToMs(from)) : []
      s.timed.push({ startMs: samplesToMs(from), endMs: samplesToMs(end), text, ...(words.length ? { words } : {}) })
    }
    s.confirmed.push(text)
    publish(s)
  })
}

/** Segment closed by the VAD: padded (the VAD delays the speech start by ~0.25 s) and confirmed. */
function commitSegment(s: CohereSession, seg: SherpaSpeechSegment): void {
  const from = Math.max(s.commitPos, seg.start - SEG_PREROLL)
  const end = Math.min(s.buffer.samples, seg.start + seg.samples.length + SEG_POSTROLL)
  s.commitPos = Math.max(s.commitPos, end)
  s.segments += 1
  transcribeRange(s, from, end)
}

function drainVad(s: CohereSession): void {
  while (!s.vad.isEmpty()) {
    const seg = s.vad.front(false) // copy: the internal buffer is reused on pop
    s.vad.pop()
    commitSegment(s, seg)
  }
}

function feedVad(s: CohereSession, chunk: Float32Array): void {
  const all = new Float32Array(s.leftover.length + chunk.length)
  all.set(s.leftover)
  all.set(chunk, s.leftover.length)
  let off = 0
  for (; off + VAD_WINDOW <= all.length; off += VAD_WINDOW) {
    s.vad.acceptWaveform(all.subarray(off, off + VAD_WINDOW))
  }
  s.leftover = all.slice(off)
}

async function status(): Promise<SttEngineStatus> {
  const complete = filesComplete()
  const ready = isParakeetReady(COHERE_MODEL_ID)
  const detail = {
    defaultModelId: COHERE_MODEL_ID,
    filesComplete: complete,
    ready,
    dir: modelsDir(),
    vad: sileroVadPath(),
    vadUrl: SILERO_VAD_URL,
  }
  if (!sherpa) {
    return {
      engine: ENGINE_ID,
      available: false,
      installed: ready,
      reason: `the sherpa-onnx-node module (the VAD) did not load: ${loadError}`,
      detail,
    }
  }
  if (transcribeLoadError) {
    return {
      engine: ENGINE_ID,
      available: false,
      installed: ready,
      reason: `the transcribe-cpp module did not load: ${transcribeLoadError}`,
      detail,
    }
  }
  if (!complete) {
    return {
      engine: ENGINE_ID,
      available: false,
      installed: false,
      reason: `the Cohere Transcribe file has not been downloaded yet (~528 MB at <userData>/voice/models/${COHERE_MODEL_ID})`,
      detail,
    }
  }
  return {
    engine: ENGINE_ID,
    available: true,
    installed: ready,
    reason: ready ? undefined : 'the file is downloaded; the Silero VAD has not been fetched yet',
    detail: { ...detail, loaded: modelEntry ? { loadMs: modelEntry.loadMs, error: modelEntry.error } : null },
  }
}

async function start(input: SttStartInput, onPartial: (text: string) => void): Promise<SttHandle> {
  const st = await status()
  if (!st.available) throw new Error(st.reason || 'the Cohere engine is not available')
  const mod = sherpa
  if (!mod) throw new Error(`sherpa-onnx-node is not available: ${loadError}`)

  const modelId = input.modelId || COHERE_MODEL_ID
  if (modelId !== COHERE_MODEL_ID) {
    throw new Error(`the Cohere engine only has the model "${COHERE_MODEL_ID}" (got "${modelId}")`)
  }

  // Any preparation or loading error comes out at start, not in the middle of the speech.
  await ensureParakeetPrepared(COHERE_MODEL_ID)
  await loadModel()

  const s: CohereSession = {
    language: resolveCohereLanguage(input.language),
    words: input.timestamps === 'words',
    onPartial,
    live: input.live,
    vad: new mod.Vad(
      {
        sileroVad: {
          model: sileroVadPath(),
          threshold: 0.5,
          minSilenceDuration: 0.5,
          minSpeechDuration: 0.25,
          windowSize: VAD_WINDOW,
          maxSpeechDuration: 30,
        },
        sampleRate: RATE,
        numThreads: 1,
        provider: 'cpu',
        debug: false,
      },
      60,
    ),
    buffer: new SampleBuffer(),
    leftover: new Float32Array(0),
    commitPos: 0,
    confirmed: [],
    lastPublished: '',
    chain: Promise.resolve(),
    stopping: false,
    cancelled: false,
    segments: 0,
    timed: [],
  }

  return {
    pushAudio(samples: Float32Array): void {
      if (s.stopping || s.cancelled) return
      s.buffer.push(samples)
      feedVad(s, samples)
      drainVad(s)
    },

    async stop(): Promise<{ text: string; audioMs: number; segments: SttSegment[] }> {
      s.stopping = true
      if (s.leftover.length) {
        const pad = new Float32Array(VAD_WINDOW)
        pad.set(s.leftover)
        s.vad.acceptWaveform(pad)
        s.leftover = new Float32Array(0)
      }
      s.vad.flush()
      drainVad(s)
      // The VAD saw no speech at all (very short speech): transcribe everything.
      if (s.segments === 0 && s.buffer.samples >= RATE * 0.3) transcribeRange(s, 0, s.buffer.samples)

      const timedOut = await Promise.race([
        s.chain.then(() => false),
        new Promise<boolean>((r) => setTimeout(() => r(true), STOP_TIMEOUT_MS)),
      ])
      publish(s)
      if (timedOut) throw new Error(`the transcription did not finish in ${STOP_TIMEOUT_MS / 1000} s`)
      return { text: s.confirmed.filter(Boolean).join(' '), audioMs: samplesToMs(s.buffer.samples), segments: s.timed }
    },

    async cancel(): Promise<void> {
      s.cancelled = true
      s.stopping = true
      s.confirmed = []
    },
  }
}

export const cohereEngine: SttEngine = {
  id: ENGINE_ID,
  label: ENGINE_LABEL,
  defaultModelId: COHERE_MODEL_ID,
  status,
  warm,
  release,
  start,
}
