import { execFile } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import type { RuntimeAuthState, RuntimeSignInPrompt } from '@shared/agent-runtimes'
import { userShellEnv } from '../../../shell-env'
import { acpDriver } from '../acp/driver'
import { commandSignIn } from '../acp/sign-in'
import type { AcpFlavor } from '../acp/session'

/**
 * Muse Code (Meta), run as `muse acp` from the person's own install, with their Meta sign-in or
 * `META_API_KEY`. Checked against Muse Code 1.4.28: `initialize` answers with the `muse-login` method and
 * HTTP MCP support, and `session/new` without a sign-in fails with "log in to Muse before opening a session".
 */

export const MUSE_MIN_VERSION = '1.4.0'

/**
 * Muse's own shell and file writes are switched off: Orbit has its own, with its permission cards and
 * revert journal. Reading files stays (there is no flag for it). The approval mode is chosen per session by
 * the client in ACP, so there is no approval flag here.
 */
const FLAVOR: AcpFlavor = {
  argv: ['acp', '--disable-shell', '--disable-write', '--no-session-log'],
  env: () => ({ ...userShellEnv() }),
  signedOutPattern: /log.?in|not logged|credential|api key/iu,
  authMethodId: () => 'muse-login',
}

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/gu

/**
 * `muse login` prints a page of Meta and a code, then waits for the person to approve it:
 *
 *     Open this page to sign in:
 *       https://auth.meta.com/oauth/device/?code=XXXX-XXXX
 *     confirm this code matches:
 *       XXXX-XXXX
 */
export function parseMuseSignIn(output: string): RuntimeSignInPrompt | null {
  const text = output.replace(ANSI, '')
  const url = /https:\/\/(?:[a-z0-9-]+\.)*meta\.com\/[^\s]*/iu.exec(text)?.[0]
  const code = /confirm this code[^\n]*\n+\s*([A-Z0-9]{3,6}(?:-[A-Z0-9]{3,6})+)/iu.exec(text)?.[1]
  if (!url && !code) return null
  // The CLI has no terminal here, so Orbit opens the page.
  return { ...(url ? { url } : {}), ...(code ? { code } : {}), openUrl: true }
}

function run(file: string, args: string[]): Promise<{ code: number; text: string }> {
  return new Promise((resolve) => {
    execFile(file, args, { env: userShellEnv(), timeout: 15_000, windowsHide: true }, (error, stdout, stderr) => {
      const code = error ? ((error as { code?: number }).code ?? 1) || 1 : 0
      resolve({ code, text: `${stdout}\n${stderr}`.replace(ANSI, '') })
    })
  })
}

/** `muse usage` needs no model turn: it exits with 0 when signed in and says "not logged in" when not. */
export function museAuthFrom(result: { code: number; text: string }): RuntimeAuthState {
  if (result.code === 0) return { kind: 'signed-in', method: 'meta' }
  if (/not logged in|log in first|muse login/iu.test(result.text)) return { kind: 'signed-out' }
  // Offline, or any other failure: it does not say the person is signed out.
  return { kind: 'unknown', reason: result.text.trim().split('\n')[0]?.slice(0, 200) }
}

async function authStatus(cli: { path: string }): Promise<RuntimeAuthState> {
  if (userShellEnv().META_API_KEY) return { kind: 'signed-in', method: 'api-key' }
  return museAuthFrom(await run(cli.path, ['usage']))
}

function candidates(): string[] {
  const home = os.homedir()
  return [path.join(home, '.local', 'bin', 'muse'), '/opt/homebrew/bin/muse', '/usr/local/bin/muse']
}

export const museDriver = acpDriver({
  id: 'muse',
  label: 'Muse',
  minVersion: MUSE_MIN_VERSION,
  installCommand: () => 'curl -fsSL https://dev.meta.ai/install.sh | bash',
  names: ['muse'],
  candidates,
  flavor: FLAVOR,
  authStatus,
  signInMethod: 'muse-login',
  signIn: (cli, onPrompt) => commandSignIn(cli, ['login'], FLAVOR.env(), os.homedir(), parseMuseSignIn, onPrompt),
})
