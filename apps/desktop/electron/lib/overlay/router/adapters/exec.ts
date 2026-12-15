import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

/**
 * The only way the platform adapters start a process: a file and an argument vector, never a shell
 * string. Adapters take this as a constructor argument so tests can run them against a fake system.
 */
export type Exec = (file: string, args: readonly string[], options?: { env?: Record<string, string> }) => Promise<{ stdout: string }>

const run = promisify(execFile)
export const EXEC_TIMEOUT_MS = 8000

export const defaultExec: Exec = (file, args, options) =>
  run(file, [...args], {
    timeout: EXEC_TIMEOUT_MS,
    maxBuffer: 4 * 1024 * 1024,
    ...(options?.env ? { env: { ...process.env, ...options.env } } : {}),
  })

/** Last line of defence of every adapter's `openUrl`: only an absolute http(s) address, no whitespace or control characters. */
export function assertHttpUrl(url: string): void {
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
  if (!/^https?:\/\/[^\s\u0000-\u001f\u007f]+$/i.test(url)) throw new Error('only http(s) addresses may be opened')
}
