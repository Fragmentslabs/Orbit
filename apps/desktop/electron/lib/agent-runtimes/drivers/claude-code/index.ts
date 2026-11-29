import { execFile } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import type { RuntimeAuthState, RuntimeModelInfo } from '@shared/agent-runtimes'
import { userShellEnv } from '../../../shell-env'
import { resolveCli } from '../../cli/resolve'
import { killTree, spawnAgent, StderrTail } from '../../util/child-process'
import type { AgentRuntimeDriver, CliInfo, SignInHandle } from '../../types'
import { ClaudeSession } from './session'
import { readClaudeUsage } from './usage'

/**
 * Claude Code, run as the person's own installed `claude`.
 *
 * Orbit never reads or keeps the sign-in: `claude auth login` writes it where the CLI
 * keeps it, and the CLI uses it. What Orbit asks is `claude auth status`.
 * Anthropic's terms apply to this use; see docs/agent-runtimes-plan.md section 10.
 */

/** Checked against this version. An older CLI may lack a flag the session passes. */
export const CLAUDE_MIN_VERSION = '2.1.317'

/** The CLI takes these aliases and picks the newest model of each family. */
const CLAUDE_MODELS: RuntimeModelInfo[] = [
  { id: 'sonnet', name: 'Sonnet', efforts: ['low', 'medium', 'high'], vision: true },
  { id: 'opus', name: 'Opus', efforts: ['low', 'medium', 'high'], vision: true },
  { id: 'haiku', name: 'Haiku', vision: true },
]

function claudeEnv(): NodeJS.ProcessEnv {
  return { ...userShellEnv() }
}

function candidates(): string[] {
  const home = os.homedir()
  return [
    path.join(home, '.local', 'bin', 'claude'),
    path.join(home, '.claude', 'local', 'claude'),
    '/opt/homebrew/bin/claude',
    '/usr/local/bin/claude',
  ]
}

/** `claude auth status` prints JSON. A failure to read it is "unknown", never "signed out". */
export function parseClaudeAuthStatus(output: string): RuntimeAuthState {
  try {
    const value = JSON.parse(output.trim()) as Record<string, unknown>
    if (value.loggedIn === true) {
      const account = [value.email, value.orgName].find((v): v is string => typeof v === 'string' && v.length > 0)
      return {
        kind: 'signed-in',
        ...(account ? { account } : {}),
        ...(typeof value.authMethod === 'string' ? { method: value.authMethod } : {}),
      }
    }
    if (value.loggedIn === false) return { kind: 'signed-out' }
  } catch {
    // not JSON
  }
  return { kind: 'unknown', reason: 'Could not read the Claude Code sign-in state.' }
}

let lastAuth: RuntimeAuthState | null = null
let activeSessions = 0

export const claudeCodeDriver: AgentRuntimeDriver = {
  id: 'claude-code',
  label: 'Claude Code',
  minVersion: CLAUDE_MIN_VERSION,
  installCommand: () => 'npm install -g @anthropic-ai/claude-code',
  capabilities: { resume: true, systemPrompt: 'append', images: true, oneShot: true, refreshesToolList: true, nativeTools: 'removed' },

  detect() {
    return resolveCli(
      { names: ['claude'], candidates: candidates(), pathEnv: claudeEnv().PATH, minVersion: CLAUDE_MIN_VERSION },
      claudeEnv(),
    )
  },

  authStatus(cli: CliInfo) {
    // `auth status` can refresh the sign-in token, and a refresh that a running session needs
    // at the same moment can lose it. While a session runs, the last answer stands.
    if (activeSessions > 0 && lastAuth) return Promise.resolve(lastAuth)
    return new Promise<RuntimeAuthState>((resolve) => {
      execFile(cli.path, ['auth', 'status'], { env: claudeEnv(), timeout: 20_000, windowsHide: true }, (error, stdout) => {
        const state = parseClaudeAuthStatus(stdout)
        // A non-zero exit still prints the state when the person is signed out.
        if (state.kind === 'unknown' && error) resolve(lastAuth ?? state)
        else {
          lastAuth = state
          resolve(state)
        }
      })
    })
  },

  async listModels() {
    return CLAUDE_MODELS
  },

  readUsage(cli, models) {
    return readClaudeUsage(cli, claudeEnv(), models)
  },

  async open(cli, options) {
    const session = await ClaudeSession.open(cli, options, claudeEnv())
    activeSessions++
    const close = session.close.bind(session)
    session.close = async () => {
      activeSessions = Math.max(0, activeSessions - 1)
      await close()
    }
    return session
  },

  signIn(cli): SignInHandle {
    const stderr = new StderrTail()
    const child = spawnAgent(cli.path, ['auth', 'login', '--claudeai'], { env: claudeEnv() })
    child.stdout?.on('data', (chunk) => stderr.add(chunk))
    child.stderr?.on('data', (chunk) => stderr.add(chunk))
    let cancelled = false
    const timer = setTimeout(() => killTree(child), 5 * 60_000)
    timer.unref?.()
    const done = new Promise<void>((resolve, reject) => {
      child.once('error', (err) => reject(err))
      child.once('exit', (code) => {
        clearTimeout(timer)
        if (code === 0) {
          lastAuth = null
          resolve()
        } else reject(new Error(cancelled ? 'cancelled' : stderr.text || 'The sign-in did not finish.'))
      })
    })
    return {
      done,
      cancel() {
        cancelled = true
        killTree(child)
      },
    }
  },
}
