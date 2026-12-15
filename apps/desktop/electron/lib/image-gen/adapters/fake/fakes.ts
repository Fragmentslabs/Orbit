import type {
  ImageDownloadProgress,
  ImageJobEvent,
  ImageModelSpec,
  ImageModelState,
  ImageRecord,
} from '@shared/image-gen'
import { ImageEngineError } from '../../domain/errors'
import { pngSize } from '../../domain/generation'
import { createRaster } from '../../domain/raster'
import { encodePng } from '../node/png-codec'
import type {
  EngineImage,
  GenerateInput,
  ImageGeneratorPort,
  ImageUpscalerPort,
  ModelFilePaths,
  UpscaleInput,
} from '../../ports/engine'
import type { ImageEventsPort, ImageLibraryPort, ModelCatalogPort, ModelStorePort } from '../../ports/storage'

/**
 * In-memory adapters for every port. They are real implementations of the contracts, used by the
 * tests of the application layer and as the reference the contract suites run against.
 */

// ---------------------------------------------------------------------------
// Pictures
// ---------------------------------------------------------------------------

/** A real, decodable PNG of one flat colour (the fakes never need anything prettier). */
export function makePng(width: number, height: number, rgb: [number, number, number] = [128, 128, 128]): Uint8Array {
  const raster = createRaster(width, height)
  for (let i = 0; i < width * height; i++) raster.data.set([rgb[0], rgb[1], rgb[2], 255], i * 4)
  return encodePng(raster)
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new ImageEngineError('cancelled', 'cancelled'))
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new ImageEngineError('cancelled', 'cancelled'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

// ---------------------------------------------------------------------------
// Engines
// ---------------------------------------------------------------------------

export interface FakeEngineOptions {
  engine?: string
  /** Time each step takes. */
  stepMs?: number
  /** When set, the run fails with this message. */
  failWith?: string
}

export class FakeGenerator implements ImageGeneratorPort {
  readonly engine: string
  readonly calls: GenerateInput[] = []
  active = 0
  maxActive = 0
  released = 0

  constructor(private readonly options: FakeEngineOptions = {}) {
    this.engine = options.engine ?? 'fake'
  }

  async generate(input: GenerateInput): Promise<EngineImage> {
    this.calls.push(input)
    this.active++
    this.maxActive = Math.max(this.maxActive, this.active)
    try {
      input.onProgress({ stage: 'loading' })
      const steps = input.generation.steps
      for (let step = 1; step <= steps; step++) {
        await sleep(this.options.stepMs ?? 0, input.signal)
        input.onProgress({ stage: 'sampling', completed: step, total: steps })
      }
      if (this.options.failWith) throw new ImageEngineError('engine-failed', this.options.failWith)
      input.onProgress({ stage: 'decoding' })
      return { png: makePng(input.generation.width, input.generation.height) }
    } finally {
      this.active--
    }
  }

  async release(): Promise<void> {
    this.released++
  }
}

export class FakeUpscaler implements ImageUpscalerPort {
  readonly engine: string
  readonly calls: UpscaleInput[] = []
  released = 0

  constructor(private readonly options: FakeEngineOptions = {}) {
    this.engine = options.engine ?? 'fake'
  }

  async upscale(input: UpscaleInput): Promise<EngineImage> {
    this.calls.push(input)
    input.onProgress({ stage: 'upscaling' })
    await sleep(this.options.stepMs ?? 0, input.signal)
    if (this.options.failWith) throw new ImageEngineError('engine-failed', this.options.failWith)
    const { width, height } = pngSize(input.png)
    const scale = input.model.upscaler?.scale ?? 4
    return { png: makePng(width * scale, height * scale) }
  }

  async release(): Promise<void> {
    this.released++
  }
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

export class MemoryCatalog implements ModelCatalogPort {
  constructor(private readonly specs: ImageModelSpec[]) {}
  async list(): Promise<ImageModelSpec[]> {
    return this.specs
  }
  async get(id: string): Promise<ImageModelSpec | undefined> {
    return this.specs.find((spec) => spec.id === id)
  }
}

export class MemoryModelStore implements ModelStorePort {
  private readonly installed = new Set<string>()
  failDownloadWith: string | null = null
  /** Time a download takes, so a test can cancel it in the middle. */
  downloadMs = 0
  readonly removed: string[] = []

  install(modelId: string): void {
    this.installed.add(modelId)
  }

  async state(model: ImageModelSpec): Promise<{ state: Exclude<ImageModelState, 'downloading'>; receivedBytes: number }> {
    const isInstalled = this.installed.has(model.id)
    const total = model.files.reduce((sum, file) => sum + (file.localPath ? 0 : file.bytes), 0)
    return { state: isInstalled ? 'installed' : 'not-installed', receivedBytes: isInstalled ? total : 0 }
  }

  async paths(model: ImageModelSpec): Promise<ModelFilePaths> {
    if (!this.installed.has(model.id)) {
      throw new ImageEngineError('model-not-installed', `the model "${model.id}" is not downloaded`)
    }
    const paths: ModelFilePaths = {}
    for (const file of model.files) paths[file.role] = file.localPath ?? `/models/${model.id}/${file.name}`
    return paths
  }

  async download(model: ImageModelSpec, onProgress: (receivedBytes: number) => void, signal: AbortSignal): Promise<void> {
    const total = model.files.reduce((sum, file) => sum + file.bytes, 0)
    onProgress(0)
    await sleep(this.downloadMs, signal)
    if (this.failDownloadWith) throw new ImageEngineError('download-failed', this.failDownloadWith)
    onProgress(total)
    this.installed.add(model.id)
  }

  async remove(model: ImageModelSpec): Promise<void> {
    this.installed.delete(model.id)
    this.removed.push(model.id)
  }
}

export class MemoryLibrary implements ImageLibraryPort {
  private readonly records = new Map<string, ImageRecord>()
  private readonly files = new Map<string, Uint8Array>()

  async add(record: ImageRecord, png: Uint8Array): Promise<void> {
    this.records.set(record.id, record)
    this.files.set(record.id, png)
  }
  async list(): Promise<ImageRecord[]> {
    return [...this.records.values()]
  }
  async get(id: string): Promise<ImageRecord | undefined> {
    return this.records.get(id)
  }
  async read(id: string): Promise<Uint8Array> {
    const bytes = this.files.get(id)
    if (!bytes) throw new ImageEngineError('not-found', `image ${id} is not in the library`)
    return bytes
  }
  async update(id: string, patch: Partial<Pick<ImageRecord, 'favorite'>>): Promise<ImageRecord | undefined> {
    const current = this.records.get(id)
    if (!current) return undefined
    const next = { ...current, ...patch }
    this.records.set(id, next)
    return next
  }
  async remove(id: string): Promise<void> {
    this.records.delete(id)
    this.files.delete(id)
  }
}

export class CollectingEvents implements ImageEventsPort {
  readonly jobEvents: ImageJobEvent[] = []
  readonly downloadEvents: ImageDownloadProgress[] = []
  job(event: ImageJobEvent): void {
    this.jobEvents.push(event)
  }
  download(progress: ImageDownloadProgress): void {
    this.downloadEvents.push(progress)
  }
  stagesOf(jobId: string): string[] {
    return this.jobEvents.filter((event) => event.jobId === jobId).map((event) => event.stage)
  }
}
