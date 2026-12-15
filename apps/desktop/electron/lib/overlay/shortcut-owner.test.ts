import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { claimShortcutOwner, readShortcutOwner, releaseShortcutOwner } from './shortcut-owner'

describe('overlay shortcut owner', () => {
  let dir: string
  let file: string

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'orbit-shortcut-'))
    file = path.join(dir, 'overlay-shortcut.json')
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('claims the file for this process and reads it back', () => {
    const claim = claimShortcutOwner(file, 'Orbit', { alive: () => false, now: () => 10, pid: 100 })
    expect(claim).toEqual({ owner: { pid: 100, label: 'Orbit', since: 10 } })
    expect(readShortcutOwner(file)).toEqual({ pid: 100, label: 'Orbit', since: 10 })
  })

  it('blocks a second instance while the owner is alive', () => {
    claimShortcutOwner(file, 'Orbit', { alive: () => false, now: () => 10, pid: 100 })
    const claim = claimShortcutOwner(file, 'Orbit (dev)', { alive: (pid) => pid === 100, now: () => 20, pid: 200 })
    expect(claim).toEqual({ blockedBy: { pid: 100, label: 'Orbit', since: 10 } })
    expect(readShortcutOwner(file)?.pid).toBe(100)
  })

  it('takes over when the owner is gone', () => {
    claimShortcutOwner(file, 'Orbit', { alive: () => false, now: () => 10, pid: 100 })
    const claim = claimShortcutOwner(file, 'Orbit (dev)', { alive: () => false, now: () => 20, pid: 200 })
    expect(claim).toEqual({ owner: { pid: 200, label: 'Orbit (dev)', since: 20 } })
  })

  it('lets the same process claim again (dev restart on the same pid is not expected, but safe)', () => {
    claimShortcutOwner(file, 'Orbit', { alive: () => true, now: () => 10, pid: 100 })
    const claim = claimShortcutOwner(file, 'Orbit', { alive: () => true, now: () => 20, pid: 100 })
    expect(claim).toEqual({ owner: { pid: 100, label: 'Orbit', since: 20 } })
  })

  it('releases only when the caller owns the file', () => {
    claimShortcutOwner(file, 'Orbit', { alive: () => false, now: () => 10, pid: 100 })
    releaseShortcutOwner(file, 200)
    expect(readShortcutOwner(file)?.pid).toBe(100)
    releaseShortcutOwner(file, 100)
    expect(readShortcutOwner(file)).toBeNull()
  })
})
