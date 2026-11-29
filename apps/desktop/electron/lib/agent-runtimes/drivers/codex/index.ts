import { execFile } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import type { RuntimeAuthState, RuntimeModelInfo } from '@shared/agent-runtimes'
import { userShellEnv } from '../../../shell-env'
import { resolveCli } from '../../cli/resolve'
import { killTree, spawnAgent } from '../../util/child-process'
import type { AgentRuntimeDriver, CliInfo } from '../../types'
import { AcpConnection } from '../acp/connection'
import { commandSignIn } from '../acp/sign-in'
import { CodexSession } from './session'
import { readCodexUsage } from './usage'

/**
 * Codex, run as the person's own installed `codex` through `codex app-server`: Codex's own protocol,
 * the same one its editor extension uses. The ChatGPT adapter for ACP (`codex-acp`) was tried first, but
 * its newest version cannot read the models that Codex's backend offers today, so it offered models that a
 * ChatGPT account does not have ("The 'gpt-5.5' model is not supported ... with a ChatGPT account").
 *
 * Orbit never reads Codex's sign-in: `codex login` writes it where Codex keeps it, and Codex uses it.
 * Checked against Codex 0.172.0.
 */

export const CODEX_MIN_VERSION = '0.172.0'

const MODELS_CACHE_MS = 5 * 60_000

function codexEnv(): NodeJS.ProcessEnv {
  return { ...userShellEnv() }
}

type Json = Record<string, unknown>

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function candidates(): string[] {
  const home = os.homedir()
  return [
    path.join(home, '.local', 'bin', 'codex'),
    path.join(home, '.npm-global', 'bin', 'codex'),
    path.join(home, '.codex', 'bin', 'codex'),
    '/opt/homebrew/bin/codex',
    '/usr/local/bin/codex',
  ]
}

/** `codex login status` exits 0 only when someone is signed in, and says how. */
export function parseCodexLoginStatus(output: string, exitCode: number): RuntimeAuthState {
  if (exitCode !== 0) return { kind: 'signed-out' }
  return { kind: 'signed-in', method: /api key/iu.test(output) ? 'api-key' : 'chatgpt' }
}

function loginStatus(cli: CliInfo): Promise<RuntimeAuthState> {
  return new Promise((resolve) => {
    execFile(cli.path, ['login', 'status'], { env: codexEnv(), timeout: 20_000, windowsHide: true }, (error, stdout, stderr) => {
      const code = error ? ((error as { code?: unknown }).code ?? 1) : 0
      resolve(parseCodexLoginStatus(`${stdout}\n${stderr}`, typeof code === 'number' ? code : 1))
    })
  })
}

/** The models of a `model/list` answer: what the person's account has, the default first. */
export function parseCodexModels(result: unknown): RuntimeModelInfo[] {
  const data = isRecord(result) && Array.isArray(result.data) ? result.data.filter(isRecord) : []
  const shown = data.filter((m) => m.hidden !== true && typeof (m.model ?? m.id) === 'string')
  shown.sort((a, b) => Number(b.isDefault === true) - Number(a.isDefault === true))
  return shown.map((m) => {
    const efforts = (Array.isArray(m.supportedReasoningEfforts) ? m.supportedReasoningEfforts : [])
      .map((e) => (isRecord(e) ? e.reasoningEffort : e))
      .filter((e): e is string => typeof e === 'string')
    const modalities = Array.isArray(m.inputModalities) ? m.inputModalities : []
    const id = String(m.model ?? m.id)
    return {
      id,
      name: typeof m.displayName === 'string' && m.displayName ? m.displayName : id,
      ...(efforts.length > 0 ? { efforts } : {}),
      ...(modalities.includes('image') ? { vision: true } : {}),
    }
  })
}

/** A short-lived `codex app-server` for one request. */
async function askAppServer(cli: CliInfo, method: string): Promise<unknown> {
  const child = spawnAgent(cli.path, ['app-server'], { cwd: os.tmpdir(), env: codexEnv() })
  const timer = setTimeout(() => killTree(child), 20_000)
  timer.unref?.()
  child.on('error', () => undefined)
  const connection = new AcpConnection(child, { onNotification: () => undefined, onRequest: async () => ({}), onClose: () => undefined })
  try {
    await connection.request('initialize', { clientInfo: { name: 'orbit', title: 'Orbit', version: '1' } })
    connection.notify('initialized', {})
    return await connection.request(method, {})
  } finally {
    clearTimeout(timer)
    killTree(child)
  }
}

let modelsCache: { at: number; models: RuntimeModelInfo[] } | null = null

export const codexDriver: AgentRuntimeDriver = {
  id: 'codex',
  label: 'Codex',
  minVersion: CODEX_MIN_VERSION,
  capabilities: { resume: true, systemPrompt: 'append', images: true, oneShot: true, refreshesToolList: false, nativeTools: 'gated' },
  installCommand: () => 'npm install -g @openai/codex',

  detect() {
    const env = codexEnv()
    return resolveCli({ names: ['codex', 'codex.exe'], candidates: candidates(), pathEnv: env.PATH, minVersion: CODEX_MIN_VERSION }, env)
  },

  authStatus: loginStatus,

  async listModels(cli, auth) {
    // Signed out, Codex lists no model: the row says "sign in".
    if (auth.kind === 'signed-out') return []
    if (modelsCache && Date.now() - modelsCache.at < MODELS_CACHE_MS) return modelsCache.models
    const models = parseCodexModels(await askAppServer(cli, 'model/list'))
    if (models.length > 0) modelsCache = { at: Date.now(), models }
    return models
  },

  readUsage(cli) {
    return readCodexUsage(cli, codexEnv())
  },

  // `codex login` opens the ChatGPT page and finishes by itself when the person agrees there.
  signIn: (cli) => commandSignIn(cli, ['login'], codexEnv(), os.homedir()),

  open(cli, options) {
    return CodexSession.open(cli, options, codexEnv())
  },
}
