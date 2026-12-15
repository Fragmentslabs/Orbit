import type { ImageModelSpec } from '@shared/image-gen'
import { ImageEngineError } from '../../domain/errors'
import type { ModelFilePaths } from '../../ports/engine'
import { ServerHost } from '../../../lab/server-host'
import { freePort, spawnLauncher, type ServerLauncher, type ServerProcess } from '../../../lab/process'
import { serverArgs } from './args'

/** The pieces the Lab shares, under the names this adapter's tests and fakes already use. */
export type SdProcess = ServerProcess
export type SdLauncher = ServerLauncher
export { freePort, spawnLauncher }

export interface ServerManagerOptions {
  /** Absolute path of `sd-server`, or null when it is not installed. */
  resolveBinary: () => string | null
  launch?: SdLauncher
  port?: () => Promise<number>
  fetchImpl?: typeof fetch
  /** The server is stopped after this long without a request (it holds GBs of weights). */
  idleMs?: number
  /** How long to wait for a model to load before giving up. */
  startTimeoutMs?: number
  /** Pause between health checks. */
  pollMs?: number
}

/**
 * Owns the `sd-server` process of the generator (see `lab/server-host.ts` for the lifecycle):
 * what is specific here is the command line and the readiness probe.
 */
export class SdServerManager {
  private readonly host: ServerHost

  constructor(private readonly options: ServerManagerOptions) {
    this.host = new ServerHost({
      launch: options.launch,
      port: options.port,
      fetchImpl: options.fetchImpl,
      idleMs: options.idleMs ?? 5 * 60_000,
      startTimeoutMs: options.startTimeoutMs ?? 180_000,
      pollMs: options.pollMs ?? 250,
    })
  }

  /** The base URL of a server running `model`, starting (or restarting) it when needed. */
  async acquire(model: ImageModelSpec, paths: ModelFilePaths, signal: AbortSignal): Promise<string> {
    // Resolved before anything else is touched: without the binary there is nothing to restart.
    const binary = this.options.resolveBinary()
    if (!binary) {
      this.host.touch()
      throw new ImageEngineError(
        'engine-unavailable',
        'the image engine (sd-server) is not installed; set ORBIT_SD_BIN_DIR or place it in <userData>/image-gen/bin',
      )
    }
    return this.host.acquire(
      {
        key: `${model.id}\u0000${JSON.stringify(paths)}\u0000${(model.engineArgs ?? []).join(' ')}`,
        binary,
        args: (port) => serverArgs(model, paths, port),
        healthPath: '/sdcpp/v1/capabilities',
        failures: {
          exited: (tail) => new ImageEngineError('engine-failed', `the image engine stopped while loading ${model.id}:\n${tail}`),
          timedOut: (tail) => new ImageEngineError('engine-failed', `the image engine did not finish loading ${model.id} in time:\n${tail}`),
          cancelled: () => new ImageEngineError('cancelled', 'cancelled'),
        },
      },
      signal,
    )
  }

  /** Marks the server as in use (restarts the idle countdown). */
  touch(): void {
    this.host.touch()
  }

  async stop(): Promise<void> {
    await this.host.stop()
  }

  get isRunning(): boolean {
    return this.host.isRunning
  }
}
