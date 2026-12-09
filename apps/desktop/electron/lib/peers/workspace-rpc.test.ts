import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// The git module pulls Electron in through its IPC registration; the reads under test do not need it.
vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))

const { runWorkspaceRequest } = await import('./workspace-rpc')

describe('workspace requests of a paired desktop', () => {
  let base: string
  let project: string
  let outside: string

  beforeAll(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-ws-rpc-'))
    project = path.join(base, 'project')
    outside = path.join(base, 'outside')
    fs.mkdirSync(path.join(project, 'src'), { recursive: true })
    fs.mkdirSync(outside, { recursive: true })
    fs.writeFileSync(path.join(project, 'src', 'app.ts'), 'export const x = 1\n')
    fs.writeFileSync(path.join(project, '.env'), 'SECRET=1')
    fs.writeFileSync(path.join(outside, 'private.txt'), 'nope')
    fs.symlinkSync(outside, path.join(project, 'escape'))
  })

  afterAll(() => {
    fs.rmSync(base, { recursive: true, force: true })
  })

  it('lists a folder like the local panel does, minus the secrets', async () => {
    const result = (await runWorkspaceRequest([project], 'fs:readdir', [project])) as { ok: boolean; entries: { name: string; isDirectory: boolean }[] }
    expect(result.ok).toBe(true)
    const names = result.entries.map((e) => e.name)
    expect(names).toContain('src')
    expect(names).not.toContain('.env')
  })

  it('reads a text file with the shape the viewer expects', async () => {
    const result = (await runWorkspaceRequest([project], 'fs:readFile', [path.join(project, 'src', 'app.ts')])) as { content: string; mtimeMs: number }
    expect(result.content).toBe('export const x = 1\n')
    expect(typeof result.mtimeMs).toBe('number')
  })

  it('refuses secrets, paths outside the chat folders and symlinks that lead out', async () => {
    for (const target of [path.join(project, '.env'), path.join(outside, 'private.txt'), path.join(project, 'escape', 'private.txt'), '/etc/passwd', 'relative/path']) {
      const result = (await runWorkspaceRequest([project], 'fs:readFile', [target])) as { ok?: boolean }
      expect(result.ok, target).toBe(false)
    }
  })

  it('answers only the channels it knows', async () => {
    const result = (await runWorkspaceRequest([project], 'fs:writeFile', [{ filePath: path.join(project, 'x') }])) as { ok: boolean; error: string }
    expect(result).toEqual({ ok: false, error: 'unknown_channel' })
  })

  it('refuses git on a repository outside the chat folders and unsafe branch names', async () => {
    expect(((await runWorkspaceRequest([project], 'git:status', [outside])) as { ok: boolean }).ok).toBe(false)
    expect(((await runWorkspaceRequest([project], 'git:checkout', [project, '--orphan=x'])) as { ok: boolean }).ok).toBe(false)
    expect(((await runWorkspaceRequest([project], 'git:showFile', [project, 'abc', '.env', false])) as { ok: boolean }).ok).toBe(false)
  })
})
