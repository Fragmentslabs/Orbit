import os from 'node:os'
import path from 'node:path'
import type { RuntimeModelInfo } from '@shared/agent-runtimes'
import { userShellEnv } from '../../../shell-env'
import { resolveCli } from '../../cli/resolve'
import type { AgentRuntimeDriver } from '../../types'
import { type AcpFlavor, AcpSession } from '../acp/session'

/**
 * OpenCode, run as `opencode acp` from the person's own install.
 *
 * OpenCode lists the models of every provider it can use: its free ones with no sign-in,
 * and the ones of any provider the person connected with `opencode auth login`. Orbit
 * shows that list as it is and does not manage OpenCode's own credentials.
 */

export const OPENCODE_MIN_VERSION = '2.0.0'

const MODELS_CACHE_MS = 5 * 60_000

/**
 * OpenCode's own file, shell, todo and skill tools are denied: Orbit has its own, with its
 * permission cards and revert journal, and a second set would let the model pick the worse
 * one. A denied tool is left out of the model's list. Web fetch, subagents and web search
 * stay: Orbit has no equivalent. It merges over the person's own OpenCode config.
 */
export const OPENCODE_DENIED_TOOLS = [
  'bash',
  'edit',
  'read',
  'glob',
  'grep',
  'list',
  'patch',
  'todowrite',
  'todoread',
  'skill',
  'question',
  'lsp',
]

const FLAVOR: AcpFlavor = {
  argv: ['acp'],
  env: () => ({
    ...userShellEnv(),
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      permission: Object.fromEntries(OPENCODE_DENIED_TOOLS.map((tool) => [tool, 'deny'])),
    }),
  }),
  signedOutPattern: /auth|login|credential|api key|unauthorized/iu,
}

function candidates(): string[] {
  const home = os.homedir()
  return [
    path.join(home, '.opencode', 'bin', 'opencode'),
    path.join(home, '.local', 'bin', 'opencode'),
    '/opt/homebrew/bin/opencode',
    '/usr/local/bin/opencode',
  ]
}

/** `opencode/Big Pickle` is shown as `Big Pickle`; another provider's models keep their prefix. */
export function openCodeModelName(name: string): string {
  return name.replace(/^opencode\//u, '')
}

export function isFreeOpenCodeModel(value: string, name: string): boolean {
  return /-free$/u.test(value) || /\bfree\b/iu.test(name)
}

let modelsCache: { at: number; models: RuntimeModelInfo[] } | null = null

export const openCodeDriver: AgentRuntimeDriver = {
  id: 'opencode',
  label: 'OpenCode',
  minVersion: OPENCODE_MIN_VERSION,
  installCommand: () => 'npm install -g opencode-ai',
  capabilities: { resume: true, systemPrompt: 'per-turn', images: true, oneShot: true, refreshesToolList: true, nativeTools: 'removed' },

  detect() {
    // The shell's own PATH too: an npm install is a script that starts `node`.
    const env = userShellEnv()
    return resolveCli(
      { names: ['opencode'], candidates: candidates(), pathEnv: env.PATH, minVersion: OPENCODE_MIN_VERSION },
      env,
    )
  },

  /** OpenCode answers with no sign-in (its free models); the other providers are its own to connect. */
  async authStatus() {
    return { kind: 'not-required' }
  },

  async listModels(cli) {
    if (modelsCache && Date.now() - modelsCache.at < MODELS_CACHE_MS) return modelsCache.models
    const session = await AcpSession.open(
      cli,
      {
        orbitSessionId: 'probe',
        cwd: os.homedir(),
        extraDirectories: [],
        modelId: '',
        instructions: '',
        mcpServers: [],
      },
      FLAVOR,
    )
    try {
      const option = session.configOptions.find((o) => o.category === 'model')
      const models: RuntimeModelInfo[] = (option?.options ?? []).map((o) => ({
        id: o.value,
        name: openCodeModelName(o.name),
        ...(isFreeOpenCodeModel(o.value, o.name) ? { free: true } : {}),
      }))
      if (models.length > 0) modelsCache = { at: Date.now(), models }
      return models
    } finally {
      await session.close()
    }
  },

  open(cli, options) {
    return AcpSession.open(cli, options, FLAVOR)
  },
}
