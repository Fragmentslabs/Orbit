import fsp from 'node:fs/promises'
import path from 'node:path'
import type { ImageRecord } from '@shared/image-gen'
import { ImageEngineError } from '../../domain/errors'
import type { ImageLibraryPort } from '../../ports/storage'

/**
 * `ImageLibraryPort` on disk: `<root>/<id>.png` for the pictures and `<root>/index.json` for
 * their records. Writes to the index are serialised and atomic (temp file + rename), so a crash
 * in the middle never leaves a half-written history.
 */
export class NodeImageLibrary implements ImageLibraryPort {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly root: string) {}

  private get indexFile(): string {
    return path.join(this.root, 'index.json')
  }

  private file(id: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new ImageEngineError('invalid-request', `invalid image id: ${id}`)
    return path.join(this.root, `${id}.png`)
  }

  private async load(): Promise<ImageRecord[]> {
    try {
      const parsed = JSON.parse(await fsp.readFile(this.indexFile, 'utf8')) as unknown
      return Array.isArray(parsed) ? (parsed as ImageRecord[]) : []
    } catch {
      return []
    }
  }

  private async save(records: ImageRecord[]): Promise<void> {
    await fsp.mkdir(this.root, { recursive: true })
    const tmp = `${this.indexFile}.tmp`
    await fsp.writeFile(tmp, JSON.stringify(records))
    await fsp.rename(tmp, this.indexFile)
  }

  /** Runs the change after every previous one, so two writes never overwrite each other. */
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work)
    this.queue = next.catch(() => undefined)
    return next
  }

  add(record: ImageRecord, png: Uint8Array): Promise<void> {
    return this.serial(async () => {
      await fsp.mkdir(this.root, { recursive: true })
      await fsp.writeFile(this.file(record.id), png)
      await this.save([...(await this.load()), record])
    })
  }

  list(): Promise<ImageRecord[]> {
    return this.serial(() => this.load())
  }

  async get(id: string): Promise<ImageRecord | undefined> {
    return (await this.list()).find((record) => record.id === id)
  }

  async read(id: string): Promise<Uint8Array> {
    try {
      return new Uint8Array(await fsp.readFile(this.file(id)))
    } catch (err) {
      if (err instanceof ImageEngineError) throw err
      throw new ImageEngineError('not-found', `image ${id} is not in the library`)
    }
  }

  update(id: string, patch: Partial<Pick<ImageRecord, 'favorite'>>): Promise<ImageRecord | undefined> {
    return this.serial(async () => {
      const records = await this.load()
      const index = records.findIndex((record) => record.id === id)
      if (index < 0) return undefined
      records[index] = { ...records[index], ...patch }
      await this.save(records)
      return records[index]
    })
  }

  remove(id: string): Promise<void> {
    return this.serial(async () => {
      const records = await this.load()
      await fsp.rm(this.file(id), { force: true })
      await this.save(records.filter((record) => record.id !== id))
    })
  }
}
