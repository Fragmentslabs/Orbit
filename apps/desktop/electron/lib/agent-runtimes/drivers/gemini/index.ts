import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { RuntimeAuthState } from '@shared/agent-runtimes'
import { userShellEnv } from '../../../shell-env'
import { firstSemver } from '../../cli/resolve'
import { RuntimeError } from '../../types'
import { acpDriver, preferAuthMethod } from '../acp/driver'
import { commandSignIn } from '../acp/sign-in'
import { type AcpFlavor, AcpSession } from '../acp/session'

/**
 * Gemini, through Google's Antigravity CLI (`google-antigravity/antigravity-cli` on GitHub), run as
 * `antigravity acp` from the person's own install. The Gemini CLI itself no longer takes a personal
 * Google account ("this client is no longer supported ... migrate to Antigravity"), so this is the
 * way to use a Gemini plan. Checked against Antigravity CLI 1.5.19.
 *
 * Google's license does not let an app ship the program: the person installs it. Its command is named
 * `antigravity`, like the Antigravity editor's, so a file is the CLI only if its `--version` is a bare
 * version number (the editor prints three lines).
 *
 * The CLI's own tools are removed with an agent of its own: `~/.gemini/agents/orbit-runtime.md` has `tools: []`, and
 * `--agent orbit-runtime` makes it the one that runs the session. The CLI reads agents only from its Gemini
 * folder or the project's `.agents/agents/`; a path in `--agent` is ignored, and a file in the project would dirty it.
 * `manage_task` stays (it has no shell without `run_command`). Deny rules in `--settings` only refuse a call.
 * The MCP server that `session/new` carries (the Orbit bridge) is still served: its tools are named `mcp_orbit_<tool>`.
 */

export const GEMINI_MIN_VERSION = '1.5.3'

const home = () => os.homedir()

export const ORBIT_AGENT_NAME = 'orbit-runtime'
export const ORBIT_AGENT = `---
name: ${ORBIT_AGENT_NAME}
description: Runs a turn for Orbit, with the tools that Orbit gives it
mainAgent: true
subagent: false
tools: []
---
Follow the instructions in each message.
`

/** Writes the agent file when it is not there or is different. Nothing else of the folder is read or changed. */
export function writeOrbitAgent(dir: string = path.join(home(), '.gemini')): void {
  const file = path.join(dir, 'agents', `${ORBIT_AGENT_NAME}.md`)
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === ORBIT_AGENT) return
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, ORBIT_AGENT)
}

/** `--gemini-dir` must be an absolute path: a relative one is logged and ignored. */
const ACP_ARGV = ['acp', `--gemini-dir=${path.join(home(), '.gemini')}`]

const FLAVOR: AcpFlavor = {
  argv: [...ACP_ARGV, '--agent', ORBIT_AGENT_NAME],
  prepare: () => writeOrbitAgent(),
  env: () => ({ ...userShellEnv() }),
  signedOutPattern: /auth|log.?in|credential|api key|not signed/iu,
  authMethodId(init) {
    // Only a saved API key needs `authenticate`; a Google sign-in is what the CLI already holds.
    return userShellEnv().GEMINI_API_KEY ? preferAuthMethod(init, 'gemini-api-key') : undefined
  },
}

function run(file: string, args: string[]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(file, args, { env: userShellEnv(), timeout: 15_000, windowsHide: true }, (error, stdout) => {
      resolve(error ? null : stdout)
    })
  })
}

/** The version of the Antigravity CLI at `file`, or null when it is something else (the editor's command). */
export async function readAntigravityVersion(file: string): Promise<string | null> {
  const output = await run(file, ['--version'])
  if (output === null || !/^\d+\.\d+\.\d+\s*$/u.test(output)) return null
  return firstSemver(output)
}

/**
 * Signed in when a session starts without `authenticate`: the CLI answers "Authentication required"
 * otherwise. Nothing is read from the CLI's credential files.
 */
async function authStatus(cli: { path: string; version: string }): Promise<RuntimeAuthState> {
  const env = userShellEnv()
  if (env.GEMINI_API_KEY) return { kind: 'signed-in', method: 'api-key' }
  try {
    const session = await AcpSession.open(
      cli,
      { orbitSessionId: 'probe', cwd: home(), extraDirectories: [], modelId: '', instructions: '', mcpServers: [] },
      { ...FLAVOR, authMethodId: undefined },
    )
    await session.close()
    return { kind: 'signed-in', method: 'google' }
  } catch (err) {
    if (err instanceof RuntimeError && err.kind === 'signed-out') return { kind: 'signed-out' }
    return { kind: 'unknown', reason: err instanceof Error ? err.message : String(err) }
  }
}

const RELEASES = 'https://github.com/google-antigravity/antigravity-cli/releases/latest/download'

/**
 * The command that puts the CLI in `~/.local/bin`, a folder Orbit looks in even when it is not on the PATH.
 * The release has one file per system; a system with none gets no command (the row then says where to look).
 */
export function antigravityInstallCommand(platform: string = process.platform, arch: string = process.arch): string | undefined {
  const cpu = arch === 'arm64' ? 'arm64' : arch === 'x64' ? 'x64' : null
  if (!cpu) return undefined
  if (platform === 'win32') {
    const asset = `agy_cli_windows_${cpu}.zip`
    return `$d="$env:USERPROFILE\\.local\\bin"; New-Item -ItemType Directory -Force $d | Out-Null; Invoke-WebRequest ${RELEASES}/${asset} -OutFile "$env:TEMP\\agy.zip"; Expand-Archive "$env:TEMP\\agy.zip" $d -Force`
  }
  const system = platform === 'darwin' ? 'mac' : platform === 'linux' ? 'linux' : null
  if (!system) return undefined
  return `mkdir -p ~/.local/bin && curl -fsSL ${RELEASES}/agy_cli_${system}_${cpu}.tar.gz | tar -xz -C ~/.local/bin antigravity`
}

function candidates(): string[] {
  return [
    path.join(home(), '.local', 'bin', 'antigravity'),
    path.join(home(), '.local', 'bin', 'antigravity.exe'),
    path.join(home(), '.antigravity', 'bin', 'antigravity'),
    '/opt/homebrew/bin/antigravity',
    '/usr/local/bin/antigravity',
  ]
}

export const geminiDriver = acpDriver({
  id: 'gemini',
  label: 'Gemini',
  minVersion: GEMINI_MIN_VERSION,
  names: ['antigravity', 'antigravity.exe'],
  candidates,
  installCommand: () => antigravityInstallCommand(),
  readVersion: readAntigravityVersion,
  flavor: FLAVOR,
  authStatus,
  signInMethod: 'oauth-personal',
  // The CLI opens Google's page, which shows a code; the CLI then waits for it on its input.
  signInWithCode: true,
  signIn: (cli) => commandSignIn(cli, [...ACP_ARGV, '--login'], FLAVOR.env(), home()),
})
