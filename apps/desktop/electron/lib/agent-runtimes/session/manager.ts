import { randomUUID } from 'node:crypto'
import type { RuntimeId } from '@shared/agent-runtimes'
import { compareVersions } from '../cli/resolve'
import type { McpBridge } from '../tools/mcp-bridge'
import type { RuntimeTurnContext } from '../turn-context'
import { type AgentRuntimeDriver, type AgentSession, type CliInfo, RuntimeError, type RuntimeMcpServer } from '../types'
import type { BindingStore } from './binding-store'
import { instructionsHash, sessionFingerprint } from './fingerprint'

/**
 * Keeps one live native session per Orbit conversation, and its binding.
 *
 * - Same runtime and same fingerprint: the live session is reused.
 * - A different model: `setModel` when the driver has it, else a resume.
 * - A different fingerprint (instructions of an `append` driver, tools, folders):
 *   the session is resumed with the new settings when the driver can resume,
 *   else a new one starts and gets the handoff.
 * - After the app restarts, the binding resumes the native session.
 * - An idle session's process ends after `idleMs`; the binding stays.
 */

export interface AcquireRequest {
  runtimeId: RuntimeId
  orbitSessionId: string
  modelId: string
  effort?: string
  instructions: string
  toolNames: readonly string[]
  cwd: string
  extraDirectories: readonly string[]
  /** No tools and no binding: a single question (title, suggestion, summary). */
  oneShot?: boolean
  /**
   * The turn about to run. A CLI reads the tool list when its session opens, so the bridge
   * must already hold the turn's tools by then.
   */
  turn?: RuntimeTurnContext
}

export interface Lease {
  session: AgentSession
  driver: AgentRuntimeDriver
  /** The native session does not know the conversation so far: send the handoff. */
  isNew: boolean
  /** A `per-turn` driver must send the instructions with this turn. */
  sendInstructions: boolean
  /** The bridge route of this session, or null for a one-shot call. */
  bridgeKey: string | null
  release(): void
}

interface Live {
  runtimeId: RuntimeId
  session: AgentSession
  driver: AgentRuntimeDriver
  fingerprint: string
  instructionsHash: string | null
  modelId: string
  effort?: string
  cwd: string
  bridgeKey: string
  busy: boolean
  idleTimer?: ReturnType<typeof setTimeout>
}

export interface ManagerOptions {
  driver(id: RuntimeId): AgentRuntimeDriver | undefined
  cli(driver: AgentRuntimeDriver): Promise<CliInfo | null>
  store: BindingStore
  bridge(): Promise<McpBridge>
  idleMs?: number
}

const DEFAULT_IDLE_MS = 10 * 60_000

function bridgeKeyOf(orbitSessionId: string): string {
  return orbitSessionId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 96)
}

export class RuntimeSessionManager {
  readonly #live = new Map<string, Live>()

  constructor(private readonly options: ManagerOptions) {}

  async #cliFor(driver: AgentRuntimeDriver): Promise<CliInfo> {
    const cli = await this.options.cli(driver)
    if (!cli) throw new RuntimeError('not-installed', `${driver.label} is not installed on this computer.`)
    if (driver.minVersion && compareVersions(cli.version, driver.minVersion) < 0) {
      throw new RuntimeError(
        'version-too-old',
        `${driver.label} ${cli.version} is too old. Orbit needs ${driver.minVersion} or newer.`,
      )
    }
    return cli
  }

  async acquire(request: AcquireRequest): Promise<Lease> {
    const driver = this.options.driver(request.runtimeId)
    if (!driver) throw new RuntimeError('not-installed', `Unknown agent runtime: ${request.runtimeId}`)
    const cli = await this.#cliFor(driver)

    if (request.oneShot) {
      const session = await driver.open(cli, {
        orbitSessionId: `oneshot-${randomUUID()}`,
        cwd: request.cwd,
        extraDirectories: [...request.extraDirectories],
        modelId: request.modelId,
        effort: request.effort,
        instructions: request.instructions,
        mcpServers: [],
        oneShot: true,
      })
      return {
        session,
        driver,
        isNew: true,
        sendInstructions: driver.capabilities.systemPrompt === 'per-turn',
        bridgeKey: null,
        release: () => void session.close().catch(() => undefined),
      }
    }

    const perTurn = driver.capabilities.systemPrompt === 'per-turn'
    const fingerprint = sessionFingerprint({
      // A per-turn driver sends changed instructions in the next prompt: they do
      // not need a new session.
      instructions: perTurn ? '' : request.instructions,
      toolNames: request.toolNames,
      cwd: request.cwd,
      extraDirectories: request.extraDirectories,
    })
    const wantedInstructions = instructionsHash(request.instructions)

    let live = this.#live.get(request.orbitSessionId)
    if (live?.busy) throw new RuntimeError('refused', 'A turn is already running in this conversation.')
    let isNew = false

    if (live && (live.runtimeId !== request.runtimeId || live.fingerprint !== fingerprint || live.cwd !== request.cwd)) {
      const resumable = live.runtimeId === request.runtimeId && live.cwd === request.cwd && driver.capabilities.resume
      const previous = live.session.nativeSessionId
      await this.#closeLive(request.orbitSessionId)
      live = undefined
      const opened = await this.#open(driver, cli, request, fingerprint, resumable ? previous : undefined)
      live = opened.live
      isNew = opened.isNew
    } else if (live && (live.modelId !== request.modelId || live.effort !== request.effort)) {
      if (live.session.setModel) {
        await live.session.setModel(request.modelId, request.effort)
        live.modelId = request.modelId
        live.effort = request.effort
      } else {
        const previous = live.session.nativeSessionId
        await this.#closeLive(request.orbitSessionId)
        const opened = await this.#open(driver, cli, request, fingerprint, driver.capabilities.resume ? previous : undefined)
        live = opened.live
        isNew = opened.isNew
      }
    }

    if (!live) {
      const binding = await this.options.store.get(request.orbitSessionId).catch(() => null)
      const resumeId =
        binding && binding.runtimeId === request.runtimeId && binding.cwd === request.cwd && driver.capabilities.resume
          ? binding.nativeSessionId
          : undefined
      const opened = await this.#open(driver, cli, request, fingerprint, resumeId)
      live = opened.live
      isNew = opened.isNew
      // The binding knows which instructions the resumed session already got.
      if (!isNew && binding?.instructionsHash) live.instructionsHash = binding.instructionsHash
    }

    if (live.idleTimer) clearTimeout(live.idleTimer)
    live.busy = true
    const sendInstructions = perTurn && (isNew || live.instructionsHash !== wantedInstructions)
    if (sendInstructions) live.instructionsHash = wantedInstructions

    await this.options.store
      .set(request.orbitSessionId, {
        runtimeId: request.runtimeId,
        nativeSessionId: live.session.nativeSessionId,
        fingerprint,
        instructionsHash: live.instructionsHash ?? undefined,
        cwd: request.cwd,
        modelId: request.modelId,
        updatedAt: Date.now(),
      })
      .catch((err) => console.warn('[runtimes] could not save the session binding:', err))

    const held = live
    return {
      session: held.session,
      driver,
      isNew,
      sendInstructions,
      bridgeKey: held.bridgeKey,
      release: () => {
        held.busy = false
        held.idleTimer = setTimeout(() => {
          if (this.#live.get(request.orbitSessionId) === held && !held.busy) void this.#closeLive(request.orbitSessionId)
        }, this.options.idleMs ?? DEFAULT_IDLE_MS)
        held.idleTimer.unref?.()
      },
    }
  }

  async #open(
    driver: AgentRuntimeDriver,
    cli: CliInfo,
    request: AcquireRequest,
    fingerprint: string,
    resumeNativeSessionId: string | undefined,
  ): Promise<{ live: Live; isNew: boolean }> {
    const bridge = await this.options.bridge()
    const bridgeKey = bridgeKeyOf(request.orbitSessionId)
    const server: RuntimeMcpServer = bridge.register(bridgeKey, { refreshesToolList: driver.capabilities.refreshesToolList })
    if (request.turn) bridge.setTurn(bridgeKey, request.turn)
    const base = {
      orbitSessionId: request.orbitSessionId,
      cwd: request.cwd,
      extraDirectories: [...request.extraDirectories],
      modelId: request.modelId,
      effort: request.effort,
      instructions: request.instructions,
      mcpServers: [server],
    }
    let session: AgentSession
    let isNew = true
    if (resumeNativeSessionId) {
      try {
        session = await driver.open(cli, { ...base, resumeNativeSessionId })
        isNew = false
      } catch (err) {
        console.warn(`[runtimes] ${driver.id}: resume failed, starting a new session:`, err)
        session = await driver.open(cli, base)
      }
    } else {
      session = await driver.open(cli, base)
    }
    const live: Live = {
      runtimeId: request.runtimeId,
      session,
      driver,
      fingerprint,
      instructionsHash: null,
      modelId: request.modelId,
      effort: request.effort,
      cwd: request.cwd,
      bridgeKey,
      busy: false,
    }
    this.#live.set(request.orbitSessionId, live)
    return { live, isNew }
  }

  async #closeLive(orbitSessionId: string): Promise<void> {
    const live = this.#live.get(orbitSessionId)
    if (!live) return
    this.#live.delete(orbitSessionId)
    if (live.idleTimer) clearTimeout(live.idleTimer)
    const bridge = await this.options.bridge().catch(() => null)
    bridge?.unregister(live.bridgeKey)
    await live.session.close().catch(() => undefined)
  }

  /** Ends the live session of a conversation (deleted chat, provider change). */
  async close(orbitSessionId: string, forgetBinding = false): Promise<void> {
    await this.#closeLive(orbitSessionId)
    if (forgetBinding) await this.options.store.delete(orbitSessionId).catch(() => undefined)
  }

  async closeAll(): Promise<void> {
    await Promise.all([...this.#live.keys()].map((id) => this.#closeLive(id)))
  }

  liveCount(): number {
    return this.#live.size
  }
}
