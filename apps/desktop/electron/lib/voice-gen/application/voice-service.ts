import { licenseNeedsAcceptance } from '@shared/lab'
import type {
  CloneVoiceRequest,
  SpeechJobStage,
  SpeechModelInfo,
  SpeechModelSpec,
  SpeechRecord,
  SynthesizeRequest,
  SpeechEngineStatusInfo,
  VoiceRecord,
} from '@shared/voice-gen'
import { VoiceEngineError, toVoiceError } from '../domain/errors'
import { assessRamFit } from '../../lab/fit'
import { downloadBytes } from '../domain/model-rules'
import { resolveSynthesis } from '../domain/synthesis'
import { DEFAULT_VOICE, isDefaultVoice, requireVoiceName } from '../domain/voice-name'
import { parseWav } from '../domain/wav'
import type { SpeechReference } from '../ports/speech-engine'
import type {
  AudioConverterPort,
  LicensePort,
  SpeechCatalogPort,
  SpeechLibraryPort,
  SpeechModelStorePort,
  VoiceEventsPort,
  VoiceLibraryPort,
} from '../ports/storage'
import type { SpeechEngineRegistry } from './engine-registry'

export interface VoiceServiceDeps {
  catalog: SpeechCatalogPort
  store: SpeechModelStorePort
  voices: VoiceLibraryPort
  history: SpeechLibraryPort
  events: VoiceEventsPort
  engines: SpeechEngineRegistry
  converter: AudioConverterPort
  licenses: LicensePort
  /** Total memory of the machine, in GB. */
  totalMemGb: () => number
  /**
   * Called right before a job loads a model, so the composition root can make room (stop the image
   * engine on a small machine) without this service knowing the image section exists.
   */
  beforeLoad?: (model: SpeechModelSpec) => Promise<void> | void
  now?: () => number
  newId?: () => string
  random?: () => number
}

interface Job {
  id: string
  controller: AbortController
}

export type SpeechOutcome = { ok: true; record: SpeechRecord } | { ok: false; cancelled: boolean; message: string }

const DOWNLOAD_EMIT_INTERVAL_MS = 100

/** Shortest reference that has any chance of carrying a voice. */
const MIN_REFERENCE_SECONDS = 1

/**
 * The use cases of the voice section: browse and install models (with the licence acceptance
 * some need), register cloned voices (with the person's declaration), synthesize, keep the
 * history. It talks only to ports, so nothing here changes when a model or a runtime is swapped.
 *
 * One job runs at a time: the models are big and the machine is shared with the rest of the app.
 */
export class VoiceService {
  private tail: Promise<void> = Promise.resolve()
  private readonly jobs = new Map<string, Job>()
  private readonly downloads = new Map<string, AbortController>()
  private readonly downloadReceived = new Map<string, number>()
  private readonly downloadErrors = new Map<string, string>()
  private readonly now: () => number
  private readonly newId: () => string
  private readonly random: () => number

  constructor(private readonly deps: VoiceServiceDeps) {
    this.now = deps.now ?? (() => Date.now())
    this.newId = deps.newId ?? (() => globalThis.crypto.randomUUID())
    this.random = deps.random ?? Math.random
  }

  // -------------------------------------------------------------------------
  // Models
  // -------------------------------------------------------------------------

  async models(): Promise<SpeechModelInfo[]> {
    const specs = await this.deps.catalog.list()
    const memGb = this.deps.totalMemGb()
    return Promise.all(
      specs.map(async (spec): Promise<SpeechModelInfo> => {
        const stored = await this.deps.store.state(spec)
        const downloading = this.downloads.has(spec.id)
        return {
          spec,
          state: downloading ? 'downloading' : stored.state,
          receivedBytes: downloading ? (this.downloadReceived.get(spec.id) ?? stored.receivedBytes) : stored.receivedBytes,
          totalBytes: downloadBytes(spec),
          fit: assessRamFit(spec.requirements.ramGb, memGb),
          needsAcceptance: await this.needsAcceptance(spec),
          error: this.downloadErrors.get(spec.id),
        }
      }),
    )
  }

  private async needsAcceptance(spec: SpeechModelSpec): Promise<boolean> {
    return licenseNeedsAcceptance(spec.license) && !(await this.deps.licenses.isAccepted(spec.id, spec.license.name))
  }

  /** The person read the licence and accepts it for this model. */
  async acceptLicense(modelId: string): Promise<void> {
    const spec = await this.requireModel(modelId)
    await this.deps.licenses.accept(spec.id, spec.license.name)
  }

  /** Starts the download without waiting for it. `started: false` = it was already running. */
  async startDownload(modelId: string): Promise<{ started: boolean }> {
    const spec = await this.requireModel(modelId)
    if (await this.needsAcceptance(spec)) {
      throw new VoiceEngineError('license-not-accepted', `${spec.name} is under "${spec.license.name}"; accept the licence before downloading it`)
    }
    if (this.downloads.has(spec.id)) return { started: false }
    const controller = new AbortController()
    this.downloads.set(spec.id, controller)
    this.downloadErrors.delete(spec.id)
    void this.runDownload(spec, controller)
    return { started: true }
  }

  cancelDownload(modelId: string): void {
    this.downloads.get(modelId)?.abort()
  }

  async removeModel(modelId: string): Promise<void> {
    const spec = await this.requireModel(modelId)
    this.cancelDownload(spec.id)
    await this.deps.engines.releaseAll()
    await this.deps.store.remove(spec)
    this.downloadErrors.delete(spec.id)
  }

  private async runDownload(spec: SpeechModelSpec, controller: AbortController): Promise<void> {
    const total = downloadBytes(spec)
    let lastEmit = 0
    const emit = (receivedBytes: number, done: boolean, error?: string) => {
      lastEmit = this.now()
      this.deps.events.download({ modelId: spec.id, receivedBytes, totalBytes: total, done, error })
    }
    let received = (await this.deps.store.state(spec)).receivedBytes
    this.downloadReceived.set(spec.id, received)
    emit(received, false)
    try {
      await this.deps.store.download(
        spec,
        (bytes) => {
          received = bytes
          this.downloadReceived.set(spec.id, bytes)
          if (this.now() - lastEmit >= DOWNLOAD_EMIT_INTERVAL_MS) emit(bytes, false)
        },
        controller.signal,
      )
      emit(total, true)
    } catch (err) {
      const failure = toVoiceError(err, 'download-failed')
      // Cancelling is not an error: the partial stays on disk and the bar just closes.
      if (failure.code === 'cancelled' || controller.signal.aborted) emit(received, true)
      else {
        this.downloadErrors.set(spec.id, failure.message)
        emit(received, true, failure.message)
      }
    } finally {
      this.downloads.delete(spec.id)
      this.downloadReceived.delete(spec.id)
    }
  }

  /**
   * The model a request without `modelId` uses: the one that spoke last if it is still installed,
   * else the first installed. Null when nothing is installed.
   */
  async activeModel(models?: SpeechModelInfo[], preferredId?: string): Promise<SpeechModelInfo | null> {
    const all = models ?? (await this.models())
    const installed = all.filter((m) => m.state === 'installed')
    if (installed.length === 0) return null
    if (preferredId) {
      const chosen = installed.find((m) => m.spec.id === preferredId)
      if (chosen) return chosen
    }
    const last = (await this.deps.history.list())[0]
    return installed.find((m) => m.spec.id === last?.modelId) ?? installed[0]
  }

  // -------------------------------------------------------------------------
  // Voices
  // -------------------------------------------------------------------------

  async voices(): Promise<VoiceRecord[]> {
    const own = await this.deps.voices.list()
    const base: VoiceRecord = { name: DEFAULT_VOICE, kind: 'default', createdAt: 0 }
    return [base, ...own.sort((a, b) => a.name.localeCompare(b.name))]
  }

  /** The longest reference every model that clones accepts (installed ones; all of them while none is). */
  async referenceLimitSeconds(): Promise<number> {
    const models = await this.models()
    const cloners = models.filter((m) => m.spec.speech.clone)
    const installed = cloners.filter((m) => m.state === 'installed')
    const pool = installed.length > 0 ? installed : cloners
    return pool.length > 0 ? Math.min(...pool.map((m) => m.spec.speech.maxReferenceSeconds)) : 15
  }

  /**
   * Registers a voice from a recording. Needs the person's declaration (`consent.accepted`):
   * only one's own voice, or one whose owner agreed, may be cloned. The declaration is kept
   * with the voice. This is a UI action: the chat tools never call it.
   */
  async cloneVoice(request: CloneVoiceRequest): Promise<VoiceRecord> {
    if (request.consent?.accepted !== true || !request.consent.statement?.trim()) {
      throw new VoiceEngineError('consent-required', 'cloning a voice needs the declaration that it is yours or that its owner agreed')
    }
    const name = requireVoiceName(request.name)
    const transcript = (request.transcript ?? '').replace(/\s+/g, ' ').trim()
    if (!transcript) throw new VoiceEngineError('invalid-request', 'the exact transcript of the recording is required')

    const input = Buffer.from(request.audioBase64 ?? '', 'base64')
    if (input.length === 0) throw new VoiceEngineError('reference-invalid', 'the recording is empty')

    let wav: Uint8Array
    try {
      wav = await this.deps.converter.toReferenceWav({ bytes: input, extension: request.extension })
    } catch (err) {
      throw new VoiceEngineError('reference-invalid', `could not read the recording: ${(err as Error).message}`)
    }
    const info = parseWav(wav)
    if (!info) throw new VoiceEngineError('reference-invalid', 'the recording could not be converted to a WAV')
    const seconds = info.durationMs / 1000
    const limit = await this.referenceLimitSeconds()
    if (seconds > limit) {
      throw new VoiceEngineError(
        'reference-invalid',
        `the recording has ${seconds.toFixed(0)} s; use at most ${limit} s (about 10 s of clean speech is ideal)`,
      )
    }
    if (seconds < MIN_REFERENCE_SECONDS) throw new VoiceEngineError('reference-invalid', 'the recording is too short to carry a voice')

    return this.deps.voices.add({
      name,
      wav,
      transcript,
      referenceSeconds: Math.round(seconds * 10) / 10,
      consent: { basis: request.consent.basis, statement: request.consent.statement.trim(), at: this.now() },
      createdAt: this.now(),
    })
  }

  async deleteVoice(name: string): Promise<void> {
    if (isDefaultVoice(name)) throw new VoiceEngineError('invalid-request', "the model's own voice cannot be deleted")
    if (!(await this.deps.voices.get(name))) throw new VoiceEngineError('not-found', `no voice named "${name}"`)
    await this.deps.voices.remove(name)
  }

  // -------------------------------------------------------------------------
  // Jobs
  // -------------------------------------------------------------------------

  /** Validates the request now (so the caller gets a clear error) and queues the work. */
  async synthesize(request: SynthesizeRequest): Promise<{ jobId: string }> {
    const { jobId } = await this.start(request)
    return { jobId }
  }

  /** Synthesizes and WAITS for the recording (the chat tools). Aborting `signal` cancels the job. */
  async synthesizeAndWait(request: SynthesizeRequest, signal?: AbortSignal): Promise<SpeechRecord> {
    const { jobId, done } = await this.start(request)
    const stop = () => this.cancel(jobId)
    if (signal?.aborted) stop()
    signal?.addEventListener('abort', stop, { once: true })
    try {
      const outcome = await done
      if (!outcome.ok) throw new VoiceEngineError(outcome.cancelled ? 'cancelled' : 'engine-failed', outcome.message)
      return outcome.record
    } finally {
      signal?.removeEventListener('abort', stop)
    }
  }

  private async start(request: SynthesizeRequest): Promise<{ jobId: string; done: Promise<SpeechOutcome> }> {
    const spec = request.modelId
      ? await this.requireModel(request.modelId)
      : (await this.activeModel())?.spec ??
        (() => {
          throw new VoiceEngineError('model-not-installed', 'no speech model is installed; download one in the Lab → Voice section')
        })()
    const synthesis = resolveSynthesis(spec, request, this.random)
    const adapter = this.deps.engines.for(spec)
    await this.deps.store.paths(spec) // fail now, not after a wait in the queue, if it is not installed

    let reference: SpeechReference | undefined
    if (!isDefaultVoice(synthesis.voice)) {
      const voice = await this.deps.voices.get(synthesis.voice)
      if (!voice) throw new VoiceEngineError('not-found', `no voice named "${synthesis.voice}"`)
      reference = { path: voice.referencePath, transcript: voice.record.transcript ?? '' }
    }

    return this.enqueue(async (signal, report) => {
      const startedAt = this.now()
      const paths = await this.deps.store.paths(spec)
      await this.deps.beforeLoad?.(spec)
      const audio = await adapter.synthesize({ model: spec, paths, synthesis, reference, signal, onProgress: (p) => report(p.stage === 'loading' ? 'loading' : 'synthesizing') })
      const info = parseWav(audio.wav)
      if (!info || info.durationMs <= 0) throw new VoiceEngineError('engine-failed', 'the model returned no audio; try another seed')
      const record: SpeechRecord = {
        id: this.newId(),
        modelId: spec.id,
        text: synthesis.text,
        voice: synthesis.voice,
        language: synthesis.language,
        instruct: synthesis.instruct,
        seed: synthesis.seed,
        durationMs: info.durationMs,
        synthMs: this.now() - startedAt,
        sampleRate: info.sampleRate,
        createdAt: this.now(),
        origin: request.origin ?? 'lab',
      }
      await this.deps.history.add(record, audio.wav)
      return record
    })
  }

  private enqueue(
    work: (signal: AbortSignal, report: (stage: Extract<SpeechJobStage, 'loading' | 'synthesizing'>) => void) => Promise<SpeechRecord>,
  ): { jobId: string; done: Promise<SpeechOutcome> } {
    const id = this.newId()
    const controller = new AbortController()
    this.jobs.set(id, { id, controller })
    this.deps.events.job({ jobId: id, stage: 'queued' })

    const done = new Promise<SpeechOutcome>((resolve) => {
      this.tail = this.tail.then(async () => {
        let outcome: SpeechOutcome
        try {
          if (controller.signal.aborted) throw new VoiceEngineError('cancelled', 'cancelled')
          this.deps.events.job({ jobId: id, stage: 'loading' })
          const record = await work(controller.signal, (stage) => this.deps.events.job({ jobId: id, stage }))
          this.deps.events.job({ jobId: id, stage: 'done', record })
          outcome = { ok: true, record }
        } catch (err) {
          const failure = toVoiceError(err)
          const cancelled = failure.code === 'cancelled' || controller.signal.aborted
          this.deps.events.job({ jobId: id, stage: cancelled ? 'cancelled' : 'error', error: cancelled ? undefined : failure.message })
          outcome = { ok: false, cancelled, message: failure.message }
        } finally {
          this.jobs.delete(id)
        }
        resolve(outcome)
      })
    })
    return { jobId: id, done }
  }

  cancel(jobId: string): boolean {
    const job = this.jobs.get(jobId)
    if (!job) return false
    job.controller.abort()
    return true
  }

  // -------------------------------------------------------------------------
  // History and engine
  // -------------------------------------------------------------------------

  history(): Promise<SpeechRecord[]> {
    return this.deps.history.list()
  }

  async audio(id: string): Promise<Uint8Array> {
    if (!(await this.deps.history.get(id))) throw new VoiceEngineError('not-found', `no recording ${id}`)
    return this.deps.history.read(id)
  }

  setFavorite(id: string, favorite: boolean): Promise<SpeechRecord | undefined> {
    return this.deps.history.update(id, { favorite })
  }

  deleteRecording(id: string): Promise<void> {
    return this.deps.history.remove(id)
  }

  status(): SpeechEngineStatusInfo {
    return this.deps.engines.running()
  }

  /** Stops the runtime (idle, quitting, or memory is needed). */
  releaseAll(): Promise<void> {
    for (const job of this.jobs.values()) job.controller.abort()
    return this.deps.engines.releaseAll()
  }

  private async requireModel(modelId: string): Promise<SpeechModelSpec> {
    const spec = await this.deps.catalog.get(modelId)
    if (!spec) throw new VoiceEngineError('unknown-model', `no speech model "${modelId}"`)
    return spec
  }
}
