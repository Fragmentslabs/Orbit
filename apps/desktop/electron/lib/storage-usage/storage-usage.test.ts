import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorktreeInfo, WorktreeList } from '@shared/worktrees'
import { createCacheCategory } from './cache-category'
import { diskSize } from './disk'
import { createWorktreesCategory } from './worktrees-category'

let tmp: string

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'orbit-storage-'))
})
afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('diskSize', () => {
  it('counts files but never follows links out of the folder', async () => {
    const outside = path.join(tmp, 'outside')
    const inside = path.join(tmp, 'inside')
    await fs.mkdir(outside)
    await fs.mkdir(inside)
    await fs.writeFile(path.join(outside, 'big.bin'), Buffer.alloc(1024 * 1024))
    await fs.symlink(outside, path.join(inside, 'node_modules'))
    expect(await diskSize(inside)).toBeLessThan(64 * 1024)
  })
  it('is 0 for a folder that does not exist', async () => {
    expect(await diskSize(path.join(tmp, 'nope'))).toBe(0)
  })
})

describe('cache category', () => {
  it('clears the document cache and keeps its folder, and asks Chromium to clear its own', async () => {
    const docs = path.join(tmp, 'orbit-data', 'doc-cache')
    await fs.mkdir(docs, { recursive: true })
    await fs.writeFile(path.join(docs, 'a.json'), 'x'.repeat(10_000))
    const clearChromium = vi.fn(async () => {})
    const category = createCacheCategory({ userData: tmp, clearChromium })

    const result = await category.remove(['documents', 'chromium'])

    expect(result.removed).toEqual(['documents', 'chromium'])
    expect(result.freed).toBeGreaterThan(0)
    expect(clearChromium).toHaveBeenCalledOnce()
    expect(await fs.readdir(docs)).toEqual([])
  })
  it('reports an unknown id instead of touching anything', async () => {
    const category = createCacheCategory({ userData: tmp, clearChromium: async () => {} })
    const result = await category.remove(['../..'])
    expect(result.removed).toEqual([])
    expect(result.failed).toHaveLength(1)
  })
})

describe('worktrees category', () => {
  async function makeWorktree(repoName: string, name: string, linked: boolean) {
    const repo = path.join(tmp, repoName)
    const folder = path.join(tmp, 'wt', 'chats', `${repoName}-abc123`, name)
    await fs.mkdir(path.join(repo, '.git', 'worktrees', name), { recursive: true })
    await fs.mkdir(folder, { recursive: true })
    await fs.writeFile(path.join(folder, 'file.txt'), 'hello')
    if (linked) await fs.writeFile(path.join(folder, '.git'), `gitdir: ${path.join(repo, '.git', 'worktrees', name)}\n`)
    return { repo, folder }
  }

  const info = (folder: string, extra: Partial<WorktreeInfo>): WorktreeInfo => ({
    path: folder, folder, name: path.basename(folder), head: 'abc1234', primary: false, origin: 'chat',
    available: true, locked: false, changes: 0, ahead: 0, ...extra,
  })
  const listOf = (repo: string, worktrees: WorktreeInfo[]): WorktreeList => ({ repo, current: repo, worktrees })

  it('flags worktrees with pending work as destructive and clean ones as confirm', async () => {
    const a = await makeWorktree('repo', 'dirty', true)
    const b = await makeWorktree('repo', 'clean', true)
    const category = createWorktreesCategory({
      roots: () => [path.join(tmp, 'wt')],
      listRepository: async () => listOf(a.repo, [info(a.folder, { changes: 3, ahead: 1 }), info(b.folder, {})]),
      removeWorktree: async () => {},
    })
    const items = await category.list()
    const byName = Object.fromEntries(items.map((i) => [i.name, i]))
    expect(byName.dirty.safety).toBe('destructive')
    expect(byName.dirty.unsaved).toEqual({ changes: 3, ahead: 1 })
    expect(byName.clean.safety).toBe('confirm')
  })

  it('skips pipeline worktrees and marks folders git does not know as orphans', async () => {
    const piped = await makeWorktree('repo', 'piped', true)
    await makeWorktree('lost', 'left-over', false)
    const category = createWorktreesCategory({
      roots: () => [path.join(tmp, 'wt')],
      listRepository: async () => listOf(piped.repo, [info(piped.folder, { origin: 'pipeline' })]),
      removeWorktree: async () => {},
    })
    const items = await category.list()
    expect(items.map((i) => i.name)).toEqual(['left-over'])
    expect(items[0].orphan).toBe(true)
  })

  it('removes through git and the folder, and refuses paths it did not find under its roots', async () => {
    const a = await makeWorktree('repo', 'one', true)
    const removeWorktree = vi.fn(async () => {})
    const category = createWorktreesCategory({
      roots: () => [path.join(tmp, 'wt')],
      listRepository: async () => listOf(a.repo, [info(a.folder, {})]),
      removeWorktree,
    })
    const outside = path.join(tmp, 'precious')
    await fs.mkdir(outside)

    const result = await category.remove([a.folder, outside])

    expect(result.removed).toEqual([a.folder])
    expect(result.failed.map((f) => f.id)).toEqual([outside])
    expect(removeWorktree).toHaveBeenCalledWith(a.repo, a.folder)
    await expect(fs.stat(a.folder)).rejects.toThrow()
    await expect(fs.stat(outside)).resolves.toBeTruthy()
  })
})
