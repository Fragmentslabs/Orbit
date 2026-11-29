import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { RuntimeAuthState, RuntimeSignInPrompt } from '@shared/agent-runtimes'
import { userShellEnv } from '../../../shell-env'
import { acpDriver, preferAuthMethod } from '../acp/driver'
import { commandSignIn } from '../acp/sign-in'
import { readGrokUsage } from './usage'
import type { AcpFlavor } from '../acp/session'

/**
 * Grok Build, run as `grok agent stdio` from the person's own install, with their Grok sign-in
 * or `XAI_API_KEY`. Checked against Grok 1.0.92.
 */

export const GROK_MIN_VERSION = '1.0.90'

/**
 * Grok's own tools are removed: Orbit has its own, with its permission cards and revert journal. Grok
 * ignores `--tools` and `--disallowed-tools` in `agent stdio`, and `--deny` only refuses a call (the model
 * still sees the tool). An agent profile with `tools:` is what removes them, and `--no-leader` makes the
 * process read it. `search_tool` and `use_tool` stay: they are how Grok reaches an MCP server, which is how
 * the Orbit tools arrive. An empty `tools:` means "all tools", so those two must be named.
 * Checked against Grok 1.0.92.
 */
export const GROK_PROFILE_NAME = 'orbit-runtime'
export const GROK_PROFILE = `---
name: ${GROK_PROFILE_NAME}
description: Runs a turn for Orbit
tools: search_tool, use_tool
---
Follow the instructions in each message.
`

const PROFILE_PATH = path.join(os.tmpdir(), 'orbit-agent-runtimes', 'grok-orbit-runtime.md')

function writeProfile(): void {
  fs.mkdirSync(path.dirname(PROFILE_PATH), { recursive: true })
  if (!fs.existsSync(PROFILE_PATH) || fs.readFileSync(PROFILE_PATH, 'utf8') !== GROK_PROFILE) fs.writeFileSync(PROFILE_PATH, GROK_PROFILE)
}

const FLAVOR: AcpFlavor = {
  argv: ['--no-auto-update', '--no-memory', '--permission-mode', 'default', 'agent', '--agent-profile', PROFILE_PATH, '--no-leader', 'stdio'],
  env: () => ({ ...userShellEnv() }),
  prepare: writeProfile,
  signedOutPattern: /auth|log.?in|credential|api key/iu,
  authMethodId: (init) => preferAuthMethod(init, 'grok.com'),
}

/** The ANSI colors that a CLI puts in its output. */
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/gu

/**
 * `grok login` signs in with a device code: it prints a page of x.ai and a code, then waits for the person
 * to confirm that code on the page. The page and the code are what the person needs to see.
 */
export function parseGrokSignIn(output: string): RuntimeSignInPrompt | null {
  const text = output.replace(ANSI, '')
  const url = /https:\/\/(?:[a-z0-9-]+\.)*x\.ai\/[^\s]*/iu.exec(text)?.[0]
  const code = /Confirm this code[^\n]*\n+\s*([A-Z0-9]{3,5}(?:-[A-Z0-9]{3,5})+)/u.exec(text)?.[1]
  if (!url && !code) return null
  // The CLI does not open the page when it has no terminal: Orbit does.
  return { ...(url ? { url } : {}), ...(code ? { code } : {}), openUrl: true }
}

/** The exit code and the text of a command. */
function run(file: string, args: string[]): Promise<{ code: number; text: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { env: userShellEnv(), timeout: 15_000, windowsHide: true }, (error, stdout, stderr) => {
      const code = error ? ((error as { code?: number }).code ?? 1) || 1 : 0
      resolve({ code, text: `${stdout}\n${stderr}`.replace(ANSI, '') })
    })
  })
}

/** `grok whoami` answers this when the person is signed in and has used the free plan up. */
export const GROK_LIMIT_PATTERN = /usage limit/iu

/**
 * `grok whoami` exits with 0 when someone is signed in. At the limit of the free plan it exits with 1 and says so:
 * the person is still signed in, and the row must not ask them to sign in again.
 */
export function grokAuthFrom(result: { code: number; text: string }): RuntimeAuthState {
  return result.code === 0 || GROK_LIMIT_PATTERN.test(result.text) ? { kind: 'signed-in', method: 'grok.com' } : { kind: 'signed-out' }
}

async function authStatus(cli: { path: string }): Promise<RuntimeAuthState> {
  if (userShellEnv().XAI_API_KEY) return { kind: 'signed-in', method: 'api-key' }
  return grokAuthFrom(await run(cli.path, ['whoami']))
}

function candidates(): string[] {
  const home = os.homedir()
  return [
    path.join(home, '.grok', 'bin', 'grok'),
    path.join(home, '.local', 'bin', 'grok'),
    '/opt/homebrew/bin/grok',
    '/usr/local/bin/grok',
  ]
}

export const grokDriver = acpDriver({
  id: 'grok',
  label: 'Grok',
  minVersion: GROK_MIN_VERSION,
  installCommand: () => 'npm install -g @xai-official/grok',
  names: ['grok'],
  candidates,
  flavor: FLAVOR,
  authStatus,
  signInMethod: 'grok.com',
  signIn: (cli, onPrompt) => commandSignIn(cli, ['login'], FLAVOR.env(), os.homedir(), parseGrokSignIn, onPrompt),
  readUsage: (cli) => readGrokUsage(cli, FLAVOR),
})
