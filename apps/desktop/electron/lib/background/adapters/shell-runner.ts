import { spawn } from 'node:child_process'
import type { TaskOutcome, TaskSpec } from '../domain/task'
import type { RunContext, TaskRunner } from '../ports/runner'
import { userShellEnv } from '../../shell-env'

/** After SIGTERM, how long a command gets before the whole group is killed. */
const KILL_GRACE_MS = 3_000

/**
 * Runs any shell command in its own process group, so cancelling takes its children with it (a build
 * that spawned a compiler is not left running). Output goes to `report` as it comes; the exit code is
 * the outcome. The command runs through the same shell and PATH as the agent's `bash` tool.
 */
export class ShellRunner implements TaskRunner<'shell'> {
  readonly kind = 'shell' as const

  run(spec: Extract<TaskSpec, { kind: 'shell' }>, { signal, report }: RunContext): Promise<TaskOutcome> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return resolve({ ok: false, text: 'Cancelled before it started.' })
      const windows = process.platform === 'win32'
      const child = windows
        ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', spec.command], {
            cwd: spec.cwd,
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
            env: userShellEnv(),
          })
        : spawn('/bin/bash', ['-c', spec.command], { cwd: spec.cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: userShellEnv() })

      const kill = (sig: NodeJS.Signals) => {
        if (child.pid === undefined) return
        try {
          if (windows) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
          else process.kill(-child.pid, sig)
        } catch {
          /* already gone */
        }
      }
      const onAbort = () => {
        kill('SIGTERM')
        setTimeout(() => kill('SIGKILL'), KILL_GRACE_MS).unref()
      }
      signal.addEventListener('abort', onAbort, { once: true })

      child.stdout?.on('data', (chunk: Buffer) => report(chunk.toString('utf8')))
      child.stderr?.on('data', (chunk: Buffer) => report(chunk.toString('utf8')))
      child.on('error', (err) => {
        signal.removeEventListener('abort', onAbort)
        reject(err)
      })
      child.on('close', (code, sig) => {
        signal.removeEventListener('abort', onAbort)
        if (code === 0) return resolve({ ok: true, text: 'The command finished (exit code 0).' })
        resolve({ ok: false, text: sig ? `The command was stopped by ${sig}.` : `The command failed (exit code ${code}).` })
      })
    })
  }
}
