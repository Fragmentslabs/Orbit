import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/**
 * One global shortcut, one owner.
 *
 * The installed Orbit and a dev Orbit (or a second dev profile) run side by side on
 * purpose — different userData, different preferences — but ⇧⌘space is a single key on
 * the system. Both instances registering it means a press can land in the other instance
 * and the switch turned off in one of them seems to do nothing. A small file shared by
 * every profile records which running process owns the shortcut; the others report the
 * conflict instead of registering it again, and take it over when the owner goes away.
 */

export interface ShortcutOwner {
  pid: number
  /** What the owner is, for messages ("Orbit", "Orbit (dev)"). */
  label: string
  since: number
}

export interface ShortcutOwnerDeps {
  /** Is this pid a live Orbit/Electron process? */
  alive: (pid: number) => boolean
  now: () => number
  pid: number
}

export type ShortcutClaim = { owner: ShortcutOwner } | { blockedBy: ShortcutOwner }

/** True when `pid` is alive. `EPERM` means it exists but is not ours to signal. */
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Alive AND really an Electron/Orbit process: a stale file whose pid the system has
 * since handed to something unrelated must not block the shortcut.
 */
export function isOrbitProcess(pid: number): boolean {
  if (!isAlive(pid)) return false
  if (process.platform === 'win32') return true
  try {
    const command = execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' })
    return /electron|orbit/i.test(command)
  } catch {
    return false
  }
}

export function readShortcutOwner(file: string): ShortcutOwner | null {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<ShortcutOwner>
    if (typeof raw.pid !== 'number' || !Number.isInteger(raw.pid) || raw.pid <= 0) return null
    return {
      pid: raw.pid,
      label: typeof raw.label === 'string' ? raw.label : '',
      since: typeof raw.since === 'number' ? raw.since : 0,
    }
  } catch {
    return null
  }
}

const defaultDeps: ShortcutOwnerDeps = { alive: isOrbitProcess, now: () => Date.now(), pid: process.pid }

/** Takes the shortcut for this process, unless a live other instance owns it. */
export function claimShortcutOwner(file: string, label: string, deps: ShortcutOwnerDeps = defaultDeps): ShortcutClaim {
  const current = readShortcutOwner(file)
  if (current && current.pid !== deps.pid && deps.alive(current.pid)) return { blockedBy: current }
  const owner: ShortcutOwner = { pid: deps.pid, label, since: deps.now() }
  try {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(owner))
  } catch {
    // Without the file this instance still works — the file only coordinates instances.
  }
  return { owner }
}

/** Frees the shortcut when this process is the one that owns it. */
export function releaseShortcutOwner(file: string, pid = process.pid): void {
  const current = readShortcutOwner(file)
  if (!current || current.pid !== pid) return
  try {
    rmSync(file, { force: true })
  } catch {
    // Nothing to free.
  }
}

/** The owner file lives outside every profile, shared by all of them. */
export function shortcutOwnerFile(appData: string): string {
  return path.join(appData, 'orbit-shared', 'overlay-shortcut.json')
}
