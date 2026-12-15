import { spawn } from 'node:child_process'
import net from 'node:net'

/**
 * Helpers every runtime that is a child process of the Lab shares (`sd-server`,
 * `audiocpp_server`, ...): what a started process looks like to the manager, how to start a
 * real one, and how to find a free local port.
 */

/** A started process, as much as a server host needs to know about it. */
export interface ServerProcess {
  kill(): void
  /** Called once when the process ends, for any reason. */
  onExit(listener: (code: number | null) => void): void
  /** The last lines it printed (for the error message when it dies at start). */
  tail(): string
}

export type ServerLauncher = (binary: string, args: string[]) => ServerProcess

export function spawnLauncher(binary: string, args: string[]): ServerProcess {
  const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  const collect = (chunk: Buffer) => {
    log = (log + chunk.toString()).slice(-4000)
  }
  child.stdout?.on('data', collect)
  child.stderr?.on('data', collect)
  child.on('error', (err) => {
    log += `\n${err.message}`
  })
  return {
    kill: () => {
      if (!child.killed) child.kill('SIGKILL')
    },
    onExit: (listener) => {
      child.once('exit', (code) => listener(code))
      child.once('error', () => listener(null))
    },
    tail: () => log.trim().split('\n').slice(-12).join('\n'),
  }
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo
      server.close(() => resolve(port))
    })
  })
}
