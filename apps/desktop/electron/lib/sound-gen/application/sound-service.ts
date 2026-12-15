import { randomUUID } from 'node:crypto'
import {
  SOUND_DEFAULTS,
  SOUND_MODELS,
  type GenerateSoundRequest,
  type SoundJobEvent,
  type SoundModelSpec,
  type SoundRecord,
  type SoundSetup,
  type SoundVariant,
} from '@shared/sound-gen'
import { SoundEngineError } from '../domain/errors'
import type { SoundEnginePort } from '../ports/sound-engine'
import type { SoundEventsPort, SoundSettings, SoundStorePort } from '../ports/storage'

const SEED_MAX = 2 ** 31 - 1

export interface SoundServiceDeps {
  engine: SoundEnginePort
  store: SoundStorePort
  events: SoundEventsPort
  now?: () => number
  newId?: () => string
  random?: () => number
}

interface Job {
  id: string
  controller: AbortController
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/**
 * The use cases of the Music & SFX section: the setup (where the runtime and the weights are),
 * generating, cancelling and the history. It talks only to ports, so nothing here changes when a
 * model or a runtime is swapped.
 *
 * One job runs at a time: the model is big and the machine is shared with the rest of the app.
 */
export class SoundService {
  private job: Job | null = null
  private cache: SoundRecord[] | null = null

  constructor(private readonly deps: SoundServiceDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private newId(): string {
    return this.deps.newId?.() ?? randomUUID()
  }

  setup(): Promise<SoundSetup> {
    return this.setupWith()
  }

  private async setupWith(change?: Partial<SoundSettings>): Promise<SoundSetup> {
    const current = await this.deps.store.settings()
    const settings = change ? { ...current, ...change } : current
    if (change) await this.deps.store.saveSettings(settings)
    return this.deps.store.inspect(settings)
  }

  setBinary(binaryPath: string): Promise<SoundSetup> {
    return this.setupWith({ binaryPath })
  }

  setModelsDir(modelsDir: string): Promise<SoundSetup> {
    return this.setupWith({ modelsDir })
  }

  setVariant(variant: SoundVariant): Promise<SoundSetup> {
    if (!SOUND_MODELS.some((m) => m.id === variant)) {
      throw new SoundEngineError('invalid-request', `unknown model variant: ${variant}`)
    }
    return this.setupWith({ variant })
  }

  async generate(request: GenerateSoundRequest): Promise<{ jobId: string }> {
    if (this.job) throw new SoundEngineError('busy', 'a generation is already running')
    const setup = await this.setup()
    if (!setup.ready) throw new SoundEngineError('setup', 'the sound model is not set up yet')
    const model = SOUND_MODELS.find((m) => m.id === setup.variant)!
    const prompt = request.prompt?.trim() ?? ''
    if (!prompt) throw new SoundEngineError('invalid-request', 'the prompt is empty')
    if (prompt.length > SOUND_DEFAULTS.maxPrompt) {
      throw new SoundEngineError('invalid-request', `the prompt is longer than ${SOUND_DEFAULTS.maxPrompt} characters`)
    }
    const durationSeconds = clamp(Math.round(request.durationSeconds ?? SOUND_DEFAULTS.durationSeconds), 1, model.maxDurationSeconds)
    const steps = clamp(Math.round(request.steps ?? SOUND_DEFAULTS.steps), 1, SOUND_DEFAULTS.maxSteps)
    const seed =
      request.seed !== undefined && Number.isFinite(request.seed)
        ? clamp(Math.trunc(request.seed), 0, SEED_MAX)
        : Math.floor((this.deps.random?.() ?? Math.random()) * SEED_MAX)
    const cfgScale = request.cfgScale !== undefined && Number.isFinite(request.cfgScale) ? request.cfgScale : undefined
    const jobId = this.newId()
    const controller = new AbortController()
    this.job = { id: jobId, controller }
    void this.run(jobId, controller, { ...request, prompt, durationSeconds, steps, seed, cfgScale }, model)
    return { jobId }
  }

  private async run(
    jobId: string,
    controller: AbortController,
    request: GenerateSoundRequest & { prompt: string; durationSeconds: number; steps: number; seed: number; cfgScale?: number },
    model: SoundModelSpec,
  ): Promise<void> {
    const startedAt = this.now()
    this.emit({ jobId, stage: 'queued' })
    try {
      const audio = await this.deps.engine.generate({
        model,
        prompt: request.prompt,
        negativePrompt: request.negativePrompt?.trim() || undefined,
        durationSeconds: request.durationSeconds,
        steps: request.steps,
        seed: request.seed,
        cfgScale: request.cfgScale,
        signal: controller.signal,
        onProgress: (progress) => this.emit({ jobId, stage: progress.stage }),
      })
      const record: SoundRecord = {
        id: this.newId(),
        prompt: request.prompt,
        negativePrompt: request.negativePrompt?.trim() || undefined,
        variant: model.id,
        durationMs: audio.durationMs,
        genMs: this.now() - startedAt,
        seed: request.seed,
        steps: request.steps,
        cfgScale: request.cfgScale,
        createdAt: this.now(),
        origin: request.origin ?? 'lab',
      }
      await this.deps.store.saveAudio(record.id, audio.wav)
      const next = [record, ...(await this.allRecords())]
      await this.deps.store.saveHistory(next)
      this.cache = next
      this.emit({ jobId, stage: 'done', record })
    } catch (err) {
      const cancelled = err instanceof SoundEngineError && err.code === 'cancelled'
      this.emit({
        jobId,
        stage: cancelled ? 'cancelled' : 'error',
        error: cancelled ? undefined : err instanceof Error ? err.message : String(err),
      })
    } finally {
      this.job = null
    }
  }

  private emit(event: SoundJobEvent): void {
    this.deps.events.job(event)
  }

  cancel(jobId: string): boolean {
    if (this.job?.id !== jobId) return false
    this.job.controller.abort()
    return true
  }

  private async allRecords(): Promise<SoundRecord[]> {
    if (!this.cache) this.cache = await this.deps.store.history()
    return this.cache
  }

  history(): Promise<SoundRecord[]> {
    return this.allRecords()
  }

  audio(id: string): Promise<Uint8Array> {
    return this.deps.store.readAudio(id)
  }

  async setFavorite(id: string, favorite: boolean): Promise<SoundRecord | undefined> {
    const records = await this.allRecords()
    const record = records.find((r) => r.id === id)
    if (!record) return undefined
    const updated: SoundRecord = { ...record, favorite }
    const next = records.map((r) => (r.id === id ? updated : r))
    await this.deps.store.saveHistory(next)
    this.cache = next
    return updated
  }

  async deleteRecording(id: string): Promise<void> {
    const next = (await this.allRecords()).filter((r) => r.id !== id)
    await this.deps.store.saveHistory(next)
    this.cache = next
    await this.deps.store.deleteAudio(id)
  }

  status(): { running: boolean } {
    return this.deps.engine.status()
  }

  async releaseAll(): Promise<void> {
    this.job?.controller.abort()
    await this.deps.engine.release()
  }
}
