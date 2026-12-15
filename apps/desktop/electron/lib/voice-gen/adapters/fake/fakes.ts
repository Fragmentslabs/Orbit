import type { LabDownloadProgress } from '@shared/lab'
import type { SpeechJobEvent, SpeechModelSpec, SpeechModelState, SpeechRecord, VoiceRecord } from '@shared/voice-gen'
import { VoiceEngineError } from '../../domain/errors'
import { encodeWav, parseWav, tone } from '../../domain/wav'
import type { SpeechAudio, SpeechEnginePort, SpeechEngineStatus, SynthesizeInput } from '../../ports/speech-engine'
import type {
  AudioConverterPort,
  LicensePort,
  NewVoice,
  SpeechLibraryPort,
  SpeechModelStorePort,
  VoiceEventsPort,
  VoiceLibraryPort,
} from '../../ports/storage'

/**
 * In-memory adapters for every port. They are real implementations of the contracts, used by the
 * tests of the application layer and as the reference the contract suites run against.
 */

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new VoiceEngineError('cancelled', 'cancelled'))
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new VoiceEngineError('cancelled', 'cancelled'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

export interface FakeSpeechEngineOptions {
  engine?: string
  stepMs?: number
  /** Fail every synthesis with this message. */
  failWith?: string
  /** Return a WAV with no samples (what a model that never closes its sentence does). */
  silent?: boolean
}

/** "Speaks" a tone whose length follows the text, so durations are predictable. */
export class FakeSpeechEngine implements SpeechEnginePort {
  readonly engine: string
  readonly calls: SynthesizeInput[] = []
  releases = 0
  private loaded: string | null = null

  constructor(private readonly options: FakeSpeechEngineOptions = {}) {
    this.engine = options.engine ?? 'audiocpp'
  }

  async synthesize(input: SynthesizeInput): Promise<SpeechAudio> {
    this.calls.push(input)
    const step = this.options.stepMs ?? 0
    if (this.loaded !== input.model.id) {
      input.onProgress({ stage: 'loading' })
      await sleep(step, input.signal)
      this.loaded = input.model.id
    }
    if (this.options.failWith) throw new VoiceEngineError('engine-failed', this.options.failWith)
    input.onProgress({ stage: 'synthesizing' })
    await sleep(step, input.signal)
    const rate = input.model.speech.sampleRate
    // 60 ms per character, like a slow speaker; the voice changes the pitch so clones are audible in tests.
    const hz = input.reference ? 330 : 220
    const samples = this.options.silent ? new Float32Array(0) : tone(input.synthesis.text.length * 60, rate, hz)
    return { wav: encodeWav(samples, rate) }
  }

  status(): SpeechEngineStatus {
    return this.loaded ? { running: true, modelId: this.loaded } : { running: false }
  }

  async release(): Promise<void> {
    this.releases += 1
    this.loaded = null
  }
}

// ---------------------------------------------------------------------------
// Catalog, store, licences
// ---------------------------------------------------------------------------

export { StaticSpeechCatalog } from '../node/static-catalog'

export class InMemorySpeechStore implements SpeechModelStorePort {
  readonly installed = new Set<string>()
  readonly removed: string[] = []
  /** Holds a download open until `release()` is called. */
  gate: Promise<void> | null = null
  downloadError: string | null = null

  async state(model: SpeechModelSpec): Promise<{ state: Exclude<SpeechModelState, 'downloading'>; receivedBytes: number }> {
    const done = this.installed.has(model.id)
    return { state: done ? 'installed' : 'not-installed', receivedBytes: done ? model.files.reduce((n, f) => n + f.bytes, 0) : 0 }
  }

  async paths(model: SpeechModelSpec): Promise<{ model: string }> {
    if (!this.installed.has(model.id)) throw new VoiceEngineError('model-not-installed', `${model.id} is not on disk`)
    return { model: `/models/${model.id}/${model.files[0].name}` }
  }

  async download(model: SpeechModelSpec, onProgress: (received: number) => void, signal: AbortSignal): Promise<void> {
    const total = model.files.reduce((n, f) => n + f.bytes, 0)
    onProgress(Math.floor(total / 2))
    if (this.gate) await Promise.race([this.gate, sleep(10_000, signal)])
    if (signal.aborted) throw new VoiceEngineError('cancelled', 'cancelled')
    if (this.downloadError) throw new VoiceEngineError('download-failed', this.downloadError)
    onProgress(total)
    this.installed.add(model.id)
  }

  async remove(model: SpeechModelSpec): Promise<void> {
    this.removed.push(model.id)
    this.installed.delete(model.id)
  }
}

export class InMemoryLicenses implements LicensePort {
  readonly accepted = new Map<string, string>()
  async isAccepted(modelId: string, license: string): Promise<boolean> {
    return this.accepted.get(modelId) === license
  }
  async accept(modelId: string, license: string): Promise<void> {
    this.accepted.set(modelId, license)
  }
}

// ---------------------------------------------------------------------------
// Libraries
// ---------------------------------------------------------------------------

export class InMemoryVoiceLibrary implements VoiceLibraryPort {
  private readonly voices = new Map<string, { record: VoiceRecord; wav: Uint8Array }>()

  async list(): Promise<VoiceRecord[]> {
    return [...this.voices.values()].map((v) => v.record)
  }
  async get(name: string): Promise<{ record: VoiceRecord; referencePath: string } | undefined> {
    const found = this.voices.get(name)
    return found ? { record: found.record, referencePath: `/voices/${name}.wav` } : undefined
  }
  async add(voice: NewVoice): Promise<VoiceRecord> {
    const record: VoiceRecord = {
      name: voice.name,
      kind: 'cloned',
      transcript: voice.transcript,
      referenceSeconds: voice.referenceSeconds,
      consent: voice.consent,
      createdAt: voice.createdAt,
    }
    this.voices.set(voice.name, { record, wav: voice.wav })
    return record
  }
  async remove(name: string): Promise<void> {
    this.voices.delete(name)
  }
}

export class InMemorySpeechLibrary implements SpeechLibraryPort {
  private readonly items = new Map<string, { record: SpeechRecord; wav: Uint8Array }>()

  async add(record: SpeechRecord, wav: Uint8Array): Promise<void> {
    this.items.set(record.id, { record, wav })
  }
  async list(): Promise<SpeechRecord[]> {
    return [...this.items.values()].map((i) => i.record).sort((a, b) => b.createdAt - a.createdAt)
  }
  async get(id: string): Promise<SpeechRecord | undefined> {
    return this.items.get(id)?.record
  }
  async read(id: string): Promise<Uint8Array> {
    const found = this.items.get(id)
    if (!found) throw new VoiceEngineError('not-found', `no recording ${id}`)
    return found.wav
  }
  async update(id: string, patch: Partial<Pick<SpeechRecord, 'favorite'>>): Promise<SpeechRecord | undefined> {
    const found = this.items.get(id)
    if (!found) return undefined
    found.record = { ...found.record, ...patch }
    return found.record
  }
  async remove(id: string): Promise<void> {
    this.items.delete(id)
  }
}

/** Accepts WAVs as they are and "converts" anything else to a one-second tone, so tests choose the length by sending a WAV. */
export class PassthroughConverter implements AudioConverterPort {
  async toReferenceWav(input: { bytes: Uint8Array; extension: string }): Promise<Uint8Array> {
    if (parseWav(input.bytes)) return input.bytes
    if (input.extension === 'bad') throw new Error('unreadable')
    return encodeWav(tone(1000, 24000), 24000)
  }
}

export class RecordingEvents implements VoiceEventsPort {
  readonly jobs: SpeechJobEvent[] = []
  readonly downloads: LabDownloadProgress[] = []
  job(event: SpeechJobEvent): void {
    this.jobs.push(event)
  }
  download(progress: LabDownloadProgress): void {
    this.downloads.push(progress)
  }
}
