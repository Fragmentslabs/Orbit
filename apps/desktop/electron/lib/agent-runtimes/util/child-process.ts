import { type ChildProcess, spawn, type SpawnOptions } from 'node:child_process'

/**
 * Spawns an agent CLI in its own process group on POSIX, so ending it also ends
 * the shell commands it started (a hung `npm run dev` must not outlive the chat).
 */
export function spawnAgent(file: string, args: string[], options: SpawnOptions): ChildProcess {
  return spawn(file, args, {
    ...options,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
    detached: process.platform !== 'win32',
  })
}

export function killTree(child: ChildProcess, signal: NodeJS.Signals = 'SIGTERM'): void {
  if (child.exitCode !== null || child.killed) return
  try {
    if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, signal)
    else child.kill(signal)
  } catch {
    try {
      child.kill(signal)
    } catch {
      // already gone
    }
  }
}

/** The last bytes of stderr, for an error message. */
export class StderrTail {
  #text = ''
  constructor(private readonly max = 4000) {}
  add(chunk: Buffer | string): void {
    this.#text = (this.#text + String(chunk)).slice(-this.max)
  }
  get text(): string {
    return this.#text.trim()
  }
}

/** Resolves when the process has exited, with its code. */
export function exited(child: ChildProcess): Promise<number | null> {
  if (child.exitCode !== null) return Promise.resolve(child.exitCode)
  return new Promise((resolve) => child.once('exit', (code) => resolve(code)))
}
