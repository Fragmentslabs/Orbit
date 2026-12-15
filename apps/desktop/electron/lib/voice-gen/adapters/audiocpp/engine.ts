import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { VoiceEngineError } from '../../domain/errors'
import { parseWav } from '../../domain/wav'
import { ServerHost } from '../../../lab/server-host'
import type { ServerLauncher } from '../../../lab/process'
import type { SpeechAudio, SpeechEnginePort, SpeechEngineStatus, SynthesizeInput } from '../../ports/speech-engine'
import { GPU_OOM_MARKERS, NO_EOS_MARKER, serverConfig, speechRequest, withSeed, type AudioBackend } from './config'

export interface AudioCppEngineOptions {
  /** Absolute path of `audiocpp_server`, or null when it is not installed. */
  resolveBinary: () => string | null
  /** Where the per-model server configuration is written. */
  runtimeDir: string
  backend?: AudioBackend
  launch?: ServerLauncher
  port?: () => Promise<number>
  fetchImpl?: typeof fetch
  /** Stopped after this long without a request (default 10 minutes). 0 disables it. */
  idleMs?: number
  startTimeoutMs?: number
  pollMs?: number
  /** How many times a piece that never closes its sentence is retried with another seed. */
  maxRetries?: number
  writeConfig?: (file: string, json: string) => void
}

/** A synthesis can take minutes on a laptop; this only stops a hung request. */
const REQUEST_TIMEOUT_MS = 15 * 60_000

/**
 * `SpeechEnginePort` on audio.cpp's `audiocpp_server`: the process is started on the first request
 * with the model's config, kept warm while requests keep coming, and stopped when idle or when
 * the app quits (see `ServerHost`).
 *
 * Behaviour ported from the reference wrapper that was tested on the target hardware:
 *  - there is no cancel API: aborting kills the process (the next request starts a new one);
 *  - a GPU that ran out of memory stays broken until the process is recreated: restart, retry once;
 *  - a piece that never emits end-of-speech is retried with another seed.
 */
export class AudioCppEngine implements SpeechEnginePort {
  readonly engine = 'audiocpp'
  private readonly host: ServerHost
  private readonly backend: AudioBackend
  private readonly maxRetries: number
  private readonly fetchImpl: typeof fetch
  private readonly writeConfig: (file: string, json: string) => void
  private loadedModel: string | null = null

  constructor(private readonly options: AudioCppEngineOptions) {
    this.backend = options.backend ?? (process.platform === 'darwin' ? 'metal' : 'cpu')
    this.maxRetries = options.maxRetries ?? 3
    this.fetchImpl = options.fetchImpl ?? fetch
    this.writeConfig =
      options.writeConfig ??
      ((file, json) => {
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, json)
      })
    this.host = new ServerHost({
      launch: options.launch,
      port: options.port,
      fetchImpl: options.fetchImpl,
      idleMs: options.idleMs ?? 10 * 60_000,
      startTimeoutMs: options.startTimeoutMs ?? 300_000,
      pollMs: options.pollMs ?? 250,
    })
  }

  private async acquire(input: SynthesizeInput): Promise<string> {
    const binary = this.options.resolveBinary()
    if (!binary) {
      throw new VoiceEngineError(
        'engine-unavailable',
        'the voice engine (audiocpp_server) is not installed; set ORBIT_AUDIO_BIN_DIR, run `npm run audiocpp:build`, or place it in <userData>/voice-gen/bin',
      )
    }
    const { model, paths } = input
    const configFile = path.join(this.options.runtimeDir, `server-${model.id}.json`)
    const threads = Math.max(2, Math.min(8, os.availableParallelism?.() ?? os.cpus().length))
    const wasLoaded = this.host.isRunning && this.loadedModel === model.id
    if (!wasLoaded) input.onProgress({ stage: 'loading' })
    const baseUrl = await this.host.acquire(
      {
        key: `${model.id}\u0000${paths.model}`,
        binary,
        healthPath: '/health',
        args: (port) => {
          this.writeConfig(configFile, JSON.stringify(serverConfig(model, paths.model, port, this.backend, threads), null, 2))
          return ['--config', configFile, '--no-ui']
        },
        failures: {
          exited: (tail) => new VoiceEngineError('engine-failed', `the voice engine stopped while loading ${model.id}:\n${tail}`),
          timedOut: (tail) => new VoiceEngineError('engine-failed', `the voice engine did not finish loading ${model.id} in time:\n${tail}`),
          cancelled: () => new VoiceEngineError('cancelled', 'cancelled'),
        },
      },
      input.signal,
    )
    this.loadedModel = model.id
    return baseUrl
  }

  async synthesize(input: SynthesizeInput): Promise<SpeechAudio> {
    if (input.signal.aborted) throw new VoiceEngineError('cancelled', 'cancelled')
    this.guardReference(input)

    let body = speechRequest(input.model, input.synthesis, input.reference)
    let retries = 0
    let oomRetried = false

    for (;;) {
      const baseUrl = await this.acquire(input)
      input.onProgress({ stage: 'synthesizing' })
      let response: Response
      try {
        response = await this.fetchImpl(`${baseUrl}/v1/audio/speech`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.any([input.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
        })
      } catch (err) {
        // No cancel API: the only way to stop the computation is to end the process.
        await this.host.stop()
        if (input.signal.aborted) throw new VoiceEngineError('cancelled', 'cancelled')
        throw new VoiceEngineError('engine-failed', `the voice engine did not answer: ${(err as Error).message}`)
      }

      if (response.ok) {
        const wav = new Uint8Array(await response.arrayBuffer().catch(() => new ArrayBuffer(0)))
        this.host.touch()
        if (input.signal.aborted) throw new VoiceEngineError('cancelled', 'cancelled')
        if (!parseWav(wav)) throw new VoiceEngineError('engine-failed', 'the voice engine answered with something that is not a WAV')
        return { wav }
      }

      const message = (await response.text().catch(() => '')).slice(0, 400)
      if (input.signal.aborted) {
        await this.host.stop()
        throw new VoiceEngineError('cancelled', 'cancelled')
      }
      if (GPU_OOM_MARKERS.some((marker) => message.includes(marker))) {
        await this.host.stop()
        if (oomRetried) {
          throw new VoiceEngineError(
            'engine-failed',
            'the GPU ran out of memory with this voice reference. Use a shorter reference (about 10 s) or close other apps.',
          )
        }
        oomRetried = true
        continue
      }
      if (message.includes(NO_EOS_MARKER) && retries < this.maxRetries) {
        retries += 1
        body = withSeed(body, input.synthesis.seed + retries)
        continue
      }
      this.host.touch()
      throw new VoiceEngineError('engine-failed', `the voice engine answered ${response.status}: ${message}`)
    }
  }

  /** A reference longer than the model's limit runs the codec out of memory: refuse it before it costs a restart. */
  private guardReference(input: SynthesizeInput): void {
    if (!input.reference) return
    let head: Buffer
    try {
      const fd = fs.openSync(input.reference.path, 'r')
      try {
        head = Buffer.alloc(4096)
        const read = fs.readSync(fd, head, 0, head.length, 0)
        head = head.subarray(0, read)
      } finally {
        fs.closeSync(fd)
      }
    } catch {
      throw new VoiceEngineError('reference-invalid', `the reference recording is missing: ${input.reference.path}`)
    }
    // The header alone says the length of a canonical file; for odd files `parseWav` trusts the bytes read, so only check when the size field is sane.
    const size = fs.statSync(input.reference.path).size
    const info = parseWav(head)
    if (info) {
      const seconds = (size - 44) / (info.sampleRate * info.channels * (info.bitsPerSample / 8))
      if (seconds > input.model.speech.maxReferenceSeconds + 0.5) {
        throw new VoiceEngineError(
          'reference-invalid',
          `the reference of this voice has ${seconds.toFixed(0)} s; ${input.model.name} takes at most ${input.model.speech.maxReferenceSeconds} s`,
        )
      }
    }
  }

  status(): SpeechEngineStatus {
    return this.host.isRunning ? { running: true, modelId: this.loadedModel ?? undefined } : { running: false }
  }

  async release(): Promise<void> {
    this.loadedModel = null
    await this.host.stop()
  }
}
