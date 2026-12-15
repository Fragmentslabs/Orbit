import { freePort, spawnLauncher, type ServerLauncher, type ServerProcess } from './process'

/**
 * Owns ONE helper server process of a section: starts it on demand, reuses it while the same
 * key keeps being asked for, replaces it when the key changes, stops it after a quiet period
 * and when the app quits. Loading weights is the slow part (seconds to a minute), so keeping
 * the process warm between jobs is what makes the second job fast; stopping it when idle is
 * what gives the memory back.
 *
 * What differs between runtimes is injected: the arguments, the health URL and the error
 * messages. The host never knows about images or audio.
 */
export interface ServerHostOptions {
  launch?: ServerLauncher
  port?: () => Promise<number>
  fetchImpl?: typeof fetch
  /** Stopped after this long without a request. 0 disables the idle stop. */
  idleMs: number
  /** How long to wait for the model to load before giving up. */
  startTimeoutMs: number
  /** Pause between health checks. */
  pollMs: number
}

export interface ServerStart {
  /** Identity of what is running: another key replaces the process. */
  key: string
  binary: string
  /** Arguments for the chosen port. */
  args: (port: number) => string[]
  /** Path (with leading slash) answered with 2xx when the server is ready. */
  healthPath: string
  /** Builds the error for "stopped while loading" / "did not finish loading in time". */
  failures: {
    exited: (tail: string) => Error
    timedOut: (tail: string) => Error
    cancelled: () => Error
  }
}

interface Running {
  key: string
  baseUrl: string
  process: ServerProcess
  alive: boolean
}

export class ServerHost {
  private current: Running | null = null
  private starting: Promise<Running> | null = null
  private idleTimer: NodeJS.Timeout | null = null
  private readonly launch: ServerLauncher
  private readonly port: () => Promise<number>
  private readonly fetchImpl: typeof fetch
  private readonly idleMs: number
  private readonly startTimeoutMs: number
  private readonly pollMs: number

  constructor(options: ServerHostOptions) {
    this.launch = options.launch ?? spawnLauncher
    this.port = options.port ?? freePort
    this.fetchImpl = options.fetchImpl ?? fetch
    this.idleMs = options.idleMs
    this.startTimeoutMs = options.startTimeoutMs
    this.pollMs = options.pollMs
  }

  /** The base URL of a server for `start.key`, starting (or restarting) it when needed. */
  async acquire(start: ServerStart, signal: AbortSignal): Promise<string> {
    this.touch()
    if (this.starting) await this.starting.catch(() => undefined)
    if (this.current?.alive && this.current.key === start.key) return this.current.baseUrl

    await this.stop()
    this.starting = this.start(start, signal)
    try {
      this.current = await this.starting
    } finally {
      this.starting = null
    }
    this.touch()
    return this.current.baseUrl
  }

  private async start(start: ServerStart, signal: AbortSignal): Promise<Running> {
    const port = await this.port()
    const baseUrl = `http://127.0.0.1:${port}`
    const process = this.launch(start.binary, start.args(port))
    const running: Running = { key: start.key, baseUrl, process, alive: true }
    process.onExit(() => {
      running.alive = false
      if (this.current === running) this.current = null
    })

    const deadline = Date.now() + this.startTimeoutMs
    try {
      for (;;) {
        if (signal.aborted) throw start.failures.cancelled()
        if (!running.alive) throw start.failures.exited(process.tail())
        if (await this.healthy(baseUrl, start.healthPath)) return running
        if (Date.now() > deadline) throw start.failures.timedOut(process.tail())
        await new Promise((resolve) => setTimeout(resolve, this.pollMs))
      }
    } catch (err) {
      running.alive = false
      process.kill()
      throw err
    }
  }

  private async healthy(baseUrl: string, healthPath: string): Promise<boolean> {
    try {
      const response = await this.fetchImpl(`${baseUrl}${healthPath}`, { signal: AbortSignal.timeout(2000) })
      return response.ok
    } catch {
      return false
    }
  }

  /** Marks the server as in use (restarts the idle countdown). */
  touch(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
    if (!this.current && !this.starting) return
    if (this.idleMs <= 0) return
    this.idleTimer = setTimeout(() => void this.stop(), this.idleMs)
    this.idleTimer.unref?.()
  }

  async stop(): Promise<void> {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
    const running = this.current
    this.current = null
    if (running) {
      running.alive = false
      running.process.kill()
    }
  }

  get isRunning(): boolean {
    return Boolean(this.current?.alive)
  }
}
