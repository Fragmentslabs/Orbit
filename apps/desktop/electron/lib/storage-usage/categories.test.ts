import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFragmentsCategory } from './fragments-category'
import { createMediaCategory, type MediaRecord } from './media-category'
import { createModelsCategory } from './models-category'

let tmp: string
beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'orbit-storage-cat-'))
})
afterEach(async () => {
  await fs.rm(tmp, { recursive: true, force: true })
})

describe('fragments category', () => {
  it('shows each fragment as one item sized over its whole folder', async () => {
    const folder = path.join(tmp, 'frag-a')
    await fs.mkdir(path.join(folder, 'src'), { recursive: true })
    await fs.writeFile(path.join(folder, 'manifest.json'), 'x'.repeat(5000))
    await fs.writeFile(path.join(folder, 'src', 'index.html'), 'y'.repeat(5000))
    const remove = vi.fn(async () => true)
    const category = createFragmentsCategory({
      list: async () => [{ id: 'frag-a', name: 'Studio', updatedAt: 10 }],
      folderOf: () => folder,
      remove,
    })

    const items = await category.list()
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ id: 'frag-a', name: 'Studio', safety: 'confirm' })
    expect(items[0].size).toBeGreaterThanOrEqual(10_000)

    const result = await category.remove(['frag-a', 'frag-ghost'])
    expect(remove).toHaveBeenCalledWith('frag-a')
    expect(result.removed).toEqual(['frag-a'])
    expect(result.failed.map((f) => f.id)).toEqual(['frag-ghost'])
  })
})

describe('media category', () => {
  const record = (id: string, kind: string, size: number): MediaRecord => ({ id, kind, size, path: `/x/${id}`, createdAt: 1 })

  it('groups by kind and reports what the gallery really deleted', async () => {
    let entries = [record('a.png', 'image', 100), record('b.mp4', 'video', 900), record('c.png', 'image', 50)]
    const category = createMediaCategory({
      list: async () => entries,
      // Deletes only the first of the ids it is given.
      remove: async (ids) => {
        entries = entries.filter((e) => e.id !== ids[0])
        return 1
      },
    })
    const items = await category.list()
    expect(items.map((i) => i.group)).toEqual(['image', 'video', 'image'])

    const result = await category.remove(['b.mp4', 'a.png'])
    expect(result.removed).toEqual(['b.mp4'])
    expect(result.failed).toEqual([{ id: 'a.png', message: 'Not deleted' }])
    expect(result.freed).toBe(900)
  })
  it('never forwards an id the gallery does not have', async () => {
    const remove = vi.fn(async () => 0)
    const category = createMediaCategory({ list: async () => [], remove })
    const result = await category.remove(['../../etc/passwd'])
    expect(remove).not.toHaveBeenCalled()
    expect(result.failed).toHaveLength(1)
  })
})

describe('models category', () => {
  async function layout() {
    const roots = {
      image: path.join(tmp, 'image-gen', 'models'),
      imageEngine: path.join(tmp, 'image-gen', 'bin'),
      voice: path.join(tmp, 'voice', 'models'),
      embeddings: path.join(tmp, 'memory', 'models'),
    }
    await fs.mkdir(path.join(roots.image, 'flux'), { recursive: true })
    await fs.writeFile(path.join(roots.image, 'flux', 'w.gguf'), 'x'.repeat(20_000))
    await fs.mkdir(roots.imageEngine, { recursive: true })
    await fs.writeFile(path.join(roots.imageEngine, 'sd'), 'x')
    await fs.mkdir(path.join(roots.voice, 'parakeet'), { recursive: true })
    return roots
  }

  it('lists models by family, treating the engine as one item', async () => {
    const category = createModelsCategory(await layout())
    const items = await category.list()
    expect(items.map((i) => `${i.group}:${i.name}`).sort()).toEqual(['engine:bin', 'image:flux', 'voice:parakeet'])
  })

  it('removes a model folder but refuses anything outside the roots', async () => {
    const roots = await layout()
    const category = createModelsCategory(roots)
    const outside = path.join(tmp, 'precious')
    await fs.mkdir(outside)

    const result = await category.remove([path.join(roots.image, 'flux'), outside])

    expect(result.removed).toEqual([path.join(roots.image, 'flux')])
    expect(result.failed.map((f) => f.id)).toEqual([outside])
    await expect(fs.stat(path.join(roots.image, 'flux'))).rejects.toThrow()
    await expect(fs.stat(outside)).resolves.toBeTruthy()
  })
})
