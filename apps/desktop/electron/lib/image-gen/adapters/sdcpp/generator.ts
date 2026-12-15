import { ImageEngineError, toEngineError } from '../../domain/errors'
import type { EngineImage, GenerateInput, ImageGeneratorPort } from '../../ports/engine'
import { firstImage, imgGenBody, mapProgress, type SdJob } from './args'
import type { SdServerManager } from './server-manager'

export interface SdGeneratorOptions {
  servers: SdServerManager
  fetchImpl?: typeof fetch
  /** Pause between polls of the job. */
  pollMs?: number
}

/**
 * `ImageGeneratorPort` over the native async API of `sd-server`: submit a job, poll its
 * progress, fetch the PNG, and cancel the job on the server when the signal aborts.
 */
export class SdCppGenerator implements ImageGeneratorPort {
  readonly engine = 'sdcpp'
  private readonly fetchImpl: typeof fetch
  private readonly pollMs: number

  constructor(private readonly options: SdGeneratorOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch
    this.pollMs = options.pollMs ?? 300
  }

  async generate(input: GenerateInput): Promise<EngineImage> {
    const { signal, onProgress } = input
    if (signal.aborted) throw new ImageEngineError('cancelled', 'cancelled')

    onProgress({ stage: 'loading' })
    const base = await this.options.servers.acquire(input.model, input.paths, signal)

    const submit = await this.request(`${base}/sdcpp/v1/img_gen`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(imgGenBody(input.generation, input.edit)),
    })
    if (submit.status !== 202 && !submit.ok) {
      throw new ImageEngineError('engine-failed', `the engine refused the job (${submit.status}): ${await safeText(submit)}`)
    }
    const { id } = (await submit.json()) as { id?: string }
    if (!id) throw new ImageEngineError('engine-failed', 'the engine did not return a job id')

    const onAbort = () => {
      // Best effort: the poll loop below ends the wait; this stops the work on the server.
      void this.fetchImpl(`${base}/sdcpp/v1/jobs/${id}/cancel`, { method: 'POST' }).catch(() => undefined)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      for (;;) {
        if (signal.aborted) throw new ImageEngineError('cancelled', 'cancelled')
        const response = await this.request(`${base}/sdcpp/v1/jobs/${id}`, {})
        if (!response.ok) throw new ImageEngineError('engine-failed', `could not read the job (${response.status})`)
        const job = (await response.json()) as SdJob
        this.options.servers.touch()

        if (job.status === 'completed') return { png: firstImage(job) }
        if (job.status === 'cancelled') throw new ImageEngineError('cancelled', 'cancelled')
        if (job.status === 'failed') {
          throw new ImageEngineError('engine-failed', job.error?.message ?? 'the engine failed to generate the image')
        }
        onProgress(mapProgress(job))
        await new Promise((resolve) => setTimeout(resolve, this.pollMs))
      }
    } finally {
      signal.removeEventListener('abort', onAbort)
    }
  }

  private async request(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.fetchImpl(url, init)
    } catch (err) {
      throw toEngineError(err)
    }
  }

  async release(): Promise<void> {
    await this.options.servers.stop()
  }
}

async function safeText(response: Response): Promise<string> {
  try {
    return (await response.text()).slice(0, 300)
  } catch {
    return ''
  }
}
