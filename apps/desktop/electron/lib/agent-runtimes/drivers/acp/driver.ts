import os from 'node:os'
import type { RuntimeId, RuntimeAuthState, RuntimeModelInfo, RuntimeSignInPrompt, RuntimeUsageReading } from '@shared/agent-runtimes'
import { userShellEnv } from '../../../shell-env'
import { resolveCli } from '../../cli/resolve'
import type { AgentRuntimeDriver, CliInfo, RuntimeCapabilities, SignInHandle } from '../../types'
import { acpSignIn } from './sign-in'
import { type AcpFlavor, AcpSession } from './session'

/**
 * A driver for an agent that speaks ACP: what is specific to it is a value, not code. The
 * session, the permission flow, the models and the sign-in are the same for all of them.
 */

export interface AcpDriverSpec {
  id: RuntimeId
  label: string
  /** The oldest version that was checked. */
  minVersion: string
  names: string[]
  candidates(): string[]
  /** For a CLI with no `--version`. */
  readVersion?: (file: string) => Promise<string | null>
  flavor: AcpFlavor
  authStatus(cli: CliInfo): Promise<RuntimeAuthState>
  /** The `authenticate` method that signs the person in through the browser. */
  signInMethod: string
  /** The command that installs the agent here. */
  installCommand?(): string | undefined
  /** A sign-in of the agent's own, when it has a better one than `authenticate`. */
  signIn?(cli: CliInfo, onPrompt?: (prompt: RuntimeSignInPrompt) => void): SignInHandle
  /** That sign-in ends with a code pasted back into Orbit. */
  signInWithCode?: boolean
  capabilities?: Partial<RuntimeCapabilities>
  modelName?(name: string): string
  /** The plan limits, when the agent can say them without a turn. */
  readUsage?(cli: CliInfo, models: string[]): Promise<RuntimeUsageReading | null>
}

const MODELS_CACHE_MS = 5 * 60_000

export function acpDriver(spec: AcpDriverSpec): AgentRuntimeDriver {
  let modelsCache: { at: number; models: RuntimeModelInfo[] } | null = null
  return {
    id: spec.id,
    label: spec.label,
    minVersion: spec.minVersion,
    capabilities: { resume: true, systemPrompt: 'per-turn', images: true, oneShot: true, nativeTools: 'removed', refreshesToolList: false, ...spec.capabilities },

    detect() {
      const env = userShellEnv()
      return resolveCli(
        {
          names: spec.names,
          candidates: spec.candidates(),
          pathEnv: env.PATH,
          minVersion: spec.minVersion,
          ...(spec.readVersion ? { readVersion: spec.readVersion } : {}),
        },
        env,
      )
    },

    authStatus: spec.authStatus,
    ...(spec.signInWithCode ? { signInWithCode: true } : {}),
    ...(spec.installCommand ? { installCommand: spec.installCommand } : {}),
    ...(spec.readUsage ? { readUsage: spec.readUsage } : {}),

    signIn(cli, onPrompt) {
      return spec.signIn ? spec.signIn(cli, onPrompt) : acpSignIn(cli, spec.flavor, spec.signInMethod, os.homedir())
    },

    async listModels(cli, auth) {
      // A signed-out agent cannot start a session: the row says "sign in" and lists no model.
      if (auth.kind === 'signed-out') return []
      if (modelsCache && Date.now() - modelsCache.at < MODELS_CACHE_MS) return modelsCache.models
      const session = await AcpSession.open(
        cli,
        { orbitSessionId: 'probe', cwd: os.homedir(), extraDirectories: [], modelId: '', instructions: '', mcpServers: [] },
        spec.flavor,
      )
      try {
        const models = (session.modelState?.models ?? []).map((m) => ({
          ...m,
          name: spec.modelName ? spec.modelName(m.name) : m.name,
        }))
        if (models.length > 0) modelsCache = { at: Date.now(), models }
        return models
      } finally {
        await session.close()
      }
    },

    open(cli, options) {
      return AcpSession.open(cli, options, spec.flavor)
    },
  }
}

/** The method to use among the ones an agent lists: the first of `preferred` that it has. */
export function preferAuthMethod(init: Record<string, unknown>, ...preferred: string[]): string | undefined {
  const methods = Array.isArray(init.authMethods) ? init.authMethods : []
  const ids = methods.map((m) => (typeof m === 'object' && m !== null ? (m as { id?: unknown }).id : undefined))
  return preferred.find((id) => ids.includes(id))
}
