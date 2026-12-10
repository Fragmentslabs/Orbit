import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import HOST_PY from '../bridges/linux.py?raw'
import { createPersistentRunner, type PersistentRunner, type PersistentSpawn } from '../runner'
import {
  ComputerError,
  type AppsSnapshot,
  type BridgeAction,
  type ComputerDriver,
  type ElementResult,
  type TreeRequest,
  type TreeSnapshot,
} from '../types'

/**
 * Linux driver: a persistent Python host (bridges/linux.py) speaks AT-SPI for the
 * accessibility tree and element actions, EWMH/Gdk for windows and capture, and xdotool
 * for the global pointer and keyboard. Symmetric to the Windows driver — same types, same
 * operations, same line protocol, one process that lives between calls.
 *
 * Linux has no system permission to ask for: what may be missing is python3-gi with the
 * AT-SPI typelib, the accessibility bus, or an X11 session (Wayland-only sessions keep the
 * accessibility tree but lose the screenshot and the global input). Each becomes a note
 * from `perms` or a clear error.
 */

const READ_TIMEOUT_MS = 10_000
const ACTION_TIMEOUT_MS = 15_000
/** Python + importing GObject/AT-SPI and the first bus round trip only count on the first request of each host. */
const STARTUP_GRACE_MS = 8_000

let hostFile: Promise<string> | null = null

/** Writes host.py in a folder that carries the content hash (a new Orbit version never runs the old host). */
function ensureHostFile(): Promise<string> {
  hostFile ??= (async () => {
    const hash = createHash('sha1').update(HOST_PY).digest('hex').slice(0, 10)
    const dir = path.join(os.tmpdir(), 'orbit-computer', `linux-${hash}`)
    await fsp.mkdir(dir, { recursive: true })
    const file = path.join(dir, 'host.py')
    await fsp.writeFile(file, HOST_PY, 'utf8')
    return file
  })().catch((err) => {
    hostFile = null
    throw err
  })
  return hostFile
}

const spawnHost: PersistentSpawn = (command, args) => spawn(command, args, { stdio: ['pipe', 'pipe', 'pipe'] })

let sharedRunner: PersistentRunner | null = null

function defaultRunner(): PersistentRunner {
  // -I: isolated mode — the host never imports a stray module from the temp folder or the cwd.
  sharedRunner ??= createPersistentRunner('python3', async () => ['-I', '-u', await ensureHostFile()], spawnHost, { startupGraceMs: STARTUP_GRACE_MS })
  return sharedRunner
}

/** Shuts the host down (app exit). The next use starts another one. */
export function disposeLinuxHost(): void {
  sharedRunner?.dispose()
  sharedRunner = null
}

interface CaptureResult {
  file: string
  width: number
  height: number
  method: string
}

export function createLinuxDriver(run: PersistentRunner = defaultRunner()): ComputerDriver {
  return {
    platform: 'linux',
    // directedPointer: what the directed mode delivers comes only from AT-SPI (a synthetic
    // XSendEvent is ignored by GTK, Qt and Chromium), same decision as Windows and macOS.
    capabilities: () => ({ directedPointer: true, dragNeedsGlobal: true, accessibilityTree: true, messageMouse: false }),
    perms: (signal) => run('perms', {}, { timeoutMs: READ_TIMEOUT_MS, signal }),
    // Linux has no screen capture dialog.
    requestScreen: async () => ({ before: true, granted: true }),
    apps: (signal) => run<AppsSnapshot>('apps', {}, { timeoutMs: READ_TIMEOUT_MS, signal }),
    tree: (request: TreeRequest, signal) => run<TreeSnapshot>('tree', request, { timeoutMs: READ_TIMEOUT_MS, signal }),
    act: (action: BridgeAction, signal) => {
      const { op, ...args } = action
      return run<ElementResult>(op, args, { timeoutMs: ACTION_TIMEOUT_MS, signal })
    },
    // Gives back the org.a11y.Status flag if Orbit was the one that turned it on.
    restore: async () => {
      await run('restore', {}, { timeoutMs: READ_TIMEOUT_MS }).catch(() => undefined)
    },
    capture: async (windowId, signal) => {
      const file = path.join(os.tmpdir(), 'orbit-computer', `shot-${process.pid}-${windowId}-${Date.now()}.png`)
      await fsp.mkdir(path.dirname(file), { recursive: true })
      try {
        // The host writes the PNG and returns the path: base64 through stdout would cost ~33% more.
        const done = await run<CaptureResult>('capture', { windowId, file }, { timeoutMs: READ_TIMEOUT_MS, signal })
        const buffer = await fsp.readFile(done.file)
        if (buffer.length === 0) throw new ComputerError('windowNotFound', 'The capture came out empty.')
        return buffer
      } finally {
        await fsp.rm(file, { force: true })
      }
    },
    openApp: async (app, signal) => {
      await run('openApp', { app }, { timeoutMs: ACTION_TIMEOUT_MS * 2, signal })
    },
  }
}
