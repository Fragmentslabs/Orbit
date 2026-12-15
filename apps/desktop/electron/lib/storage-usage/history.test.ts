import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { snapshotKey } from '../snapshot/key'
import { createCacheCategory } from './cache-category'
import { createChatsCategory } from './chats-category'
import { createSnapshotsCategory } from './snapshots-category'

let tmp: string
beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'orbit-storage-hist-'))
})
afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('snapshots category', () => {
  it('matches a repository to its project and flags the ones whose project is gone', async () => {
    const root = path.join(tmp, 'snapshots')
    const alive = path.join(tmp, 'proj-alive')
    const gone = path.join(tmp, 'proj-gone')
    await fs.mkdir(alive)
    for (const key of [snapshotKey(alive), snapshotKey(gone), '0123456789abcdef']) {
      await fs.mkdir(path.join(root, key), { recursive: true })
      await fs.writeFile(path.join(root, key, 'HEAD'), 'ref')
    }
    await fs.mkdir(path.join(root, 'not-a-repo'))
    const category = createSnapshotsCategory({ root, projectFolders: async () => [alive, gone] })

    const items = await category.list()

    expect(items).toHaveLength(3)
    const byId = Object.fromEntries(items.map((i) => [i.id, i]))
    expect(byId[snapshotKey(alive)]).toMatchObject({ name: 'proj-alive', group: 'active', orphan: false })
    expect(byId[snapshotKey(gone)]).toMatchObject({ group: 'orphan', orphan: true })
    expect(byId['0123456789abcdef']).toMatchObject({ name: '0123456789abcdef', orphan: true })
  })

  it('removes only the history and leaves the project alone', async () => {
    const root = path.join(tmp, 'snapshots')
    const project = path.join(tmp, 'proj')
    await fs.mkdir(project)
    await fs.writeFile(path.join(project, 'code.ts'), 'keep me')
    await fs.mkdir(path.join(root, snapshotKey(project)), { recursive: true })
    const category = createSnapshotsCategory({ root, projectFolders: async () => [project] })

    const result = await category.remove([snapshotKey(project), '../proj'])

    expect(result.removed).toEqual([snapshotKey(project)])
    expect(result.failed.map((f) => f.id)).toEqual(['../proj'])
    await expect(fs.stat(path.join(root, snapshotKey(project)))).rejects.toThrow()
    expect(await fs.readFile(path.join(project, 'code.ts'), 'utf8')).toBe('keep me')
  })
})

describe('chats category', () => {
  it('sizes a chat by its session and message files', async () => {
    const storageDir = path.join(tmp, 'storage')
    await fs.mkdir(path.join(storageDir, 'session'), { recursive: true })
    await fs.mkdir(path.join(storageDir, 'messages'), { recursive: true })
    await fs.writeFile(path.join(storageDir, 'session', 'c1.json'), 'a'.repeat(100))
    await fs.writeFile(path.join(storageDir, 'messages', 'c1.json'), 'b'.repeat(900))
    const category = createChatsCategory({
      storageDir,
      list: async () => [
        { id: 'c1', title: 'Hello', mode: 'code', updatedAt: 5 },
        { id: 'c2', archived: true },
      ],
    })

    const items = await category.list()

    expect(items[0]).toMatchObject({ id: 'c1', name: 'Hello', group: 'code', size: 1000 })
    expect(items[1]).toMatchObject({ id: 'c2', name: 'c2', group: 'archived', size: 0 })
  })

  it('refuses to delete by itself: the app’s session store owns that', async () => {
    const category = createChatsCategory({ storageDir: tmp, list: async () => [] })
    const result = await category.remove(['c1'])
    expect(result.removed).toEqual([])
    expect(result.failed).toHaveLength(1)
  })
})

describe('cache category folders', () => {
  it('clears web images and phone videos without touching other data', async () => {
    const data = path.join(tmp, 'orbit-data')
    await fs.mkdir(path.join(data, 'web-cache'), { recursive: true })
    await fs.mkdir(path.join(data, 'phone-video'), { recursive: true })
    await fs.mkdir(path.join(data, 'media'), { recursive: true })
    await fs.writeFile(path.join(data, 'web-cache', 'a.webp'), 'x'.repeat(8000))
    await fs.writeFile(path.join(data, 'phone-video', 'v.mp4'), 'x'.repeat(8000))
    await fs.writeFile(path.join(data, 'media', 'img_keep.png'), 'keep')
    const category = createCacheCategory({ userData: tmp, clearChromium: async () => {} })

    const result = await category.remove(['webImages', 'phoneVideo'])

    expect(result.removed).toEqual(['webImages', 'phoneVideo'])
    expect(await fs.readdir(path.join(data, 'web-cache'))).toEqual([])
    expect(await fs.readdir(path.join(data, 'phone-video'))).toEqual([])
    expect(await fs.readFile(path.join(data, 'media', 'img_keep.png'), 'utf8')).toBe('keep')
  })
})
