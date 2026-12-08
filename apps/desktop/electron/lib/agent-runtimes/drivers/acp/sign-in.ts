import { spawnAgent, killTree, StderrTail } from '../../util/child-process'
import { AcpConnection } from './connection'
import type { RuntimeSignInPrompt } from '@shared/agent-runtimes'
import { type CliInfo, type SignInHandle } from '../../types'
import type { AcpFlavor } from './session'

/**
 * A sign-in through the agent itself: `authenticate` with a method that opens the provider's
 * page in the browser. The agent keeps the credential in its own folder; Orbit never sees it.
 * The call ends when the person finishes in the browser, and `cancel` ends the process.
 */

const SIGN_IN_TIMEOUT_MS = 5 * 60_000

export function acpSignIn(cli: CliInfo, flavor: AcpFlavor, methodId: string, cwd: string): SignInHandle {
  const child = spawnAgent(cli.path, flavor.argv, { cwd, env: flavor.env() })
  const stderr = new StderrTail()
  child.stderr?.on('data', (chunk) => stderr.add(chunk))
  let cancelled = false
  const timer = setTimeout(() => killTree(child), SIGN_IN_TIMEOUT_MS)
  timer.unref?.()
  const done = (async () => {
    const connection = new AcpConnection(child, {
      onNotification: () => undefined,
      onRequest: async () => {
        throw new Error('Not supported during sign-in.')
      },
      onClose: () => undefined,
    })
    try {
      await connection.request('initialize', {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      })
      await connection.request('authenticate', { methodId })
    } catch (err) {
      throw new Error(cancelled ? 'cancelled' : stderr.text || (err instanceof Error ? err.message : 'The sign-in did not finish.'))
    } finally {
      clearTimeout(timer)
      killTree(child)
    }
  })()
  return {
    done,
    cancel() {
      cancelled = true
      killTree(child)
    },
  }
}

/**
 * A sign-in that is a command of the agent itself (`antigravity acp --login`): it opens the provider's
 * page, waits for the person, saves the sign-in where the agent keeps it, and exits 0 when it worked.
 */
export function commandSignIn(
  cli: CliInfo,
  args: string[],
  env: NodeJS.ProcessEnv,
  cwd: string,
  /** Reads the CLI's output for what it asks of the person (a page, a code). */
  parsePrompt?: (output: string) => RuntimeSignInPrompt | null,
  onPrompt?: (prompt: RuntimeSignInPrompt) => void,
): SignInHandle {
  const child = spawnAgent(cli.path, args, { cwd, env })
  const output = new StderrTail()
  let lastPrompt = ''
  const take = (chunk: Buffer | string) => {
    output.add(chunk)
    if (!parsePrompt || !onPrompt) return
    const prompt = parsePrompt(output.text)
    const key = JSON.stringify(prompt)
    if (prompt && key !== lastPrompt) {
      lastPrompt = key
      onPrompt(prompt)
    }
  }
  child.stdout?.on('data', take)
  child.stderr?.on('data', take)
  let cancelled = false
  const timer = setTimeout(() => killTree(child), SIGN_IN_TIMEOUT_MS)
  timer.unref?.()
  const done = new Promise<void>((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error(cancelled ? 'cancelled' : output.text || 'The sign-in did not finish.'))
    })
  })
  return {
    done,
    cancel() {
      cancelled = true
      killTree(child)
    },
    submitCode(code) {
      // One line: the CLI reads the code, or the whole URL of the page, up to the Enter. It is never logged.
      const line = code.replace(/[\r\n]+/gu, '').trim().slice(0, 4000)
      if (line && child.stdin?.writable) child.stdin.write(`${line}\n`)
    },
  }
}
