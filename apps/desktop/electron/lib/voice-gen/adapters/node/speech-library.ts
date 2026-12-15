import fsp from 'node:fs/promises'
import path from 'node:path'
import type { SpeechRecord } from '@shared/voice-gen'
import { VoiceEngineError } from '../../domain/errors'
import type { SpeechLibraryPort } from '../../ports/storage'

/**
 * `SpeechLibraryPort` on disk: `<root>/<id>.wav` and `<root>/index.json`. Writes to the index
 * are serialised and atomic (temp file + rename).
 */
export class NodeSpeechLibrary implements SpeechLibraryPort {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly root: string) {}

  private get indexFile(): string {
    return path.join(this.root, 'index.json')
  }

  private file(id: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new VoiceEngineError('invalid-request', `invalid recording id: ${id}`)
    return path.join(this.root, `${id}.wav`)
  }

  private async load(): Promise<SpeechRecord[]> {
    try {
      const parsed = JSON.parse(await fsp.readFile(this.indexFile, 'utf8')) as unknown
      return Array.isArray(parsed) ? (parsed as SpeechRecord[]) : []
    } catch {
      return []
    }
  }

  private async save(records: SpeechRecord[]): Promise<void> {
    await fsp.mkdir(this.root, { recursive: true })
    const tmp = `${this.indexFile}.tmp`
    await fsp.writeFile(tmp, JSON.stringify(records))
    await fsp.rename(tmp, this.indexFile)
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work)
    this.queue = next.catch(() => undefined)
    return next
  }

  add(record: SpeechRecord, wav: Uint8Array): Promise<void> {
    return this.serial(async () => {
      await fsp.mkdir(this.root, { recursive: true })
      await fsp.writeFile(this.file(record.id), wav)
      await this.save([...(await this.load()), record])
    })
  }

  list(): Promise<SpeechRecord[]> {
    return this.serial(async () => (await this.load()).sort((a, b) => b.createdAt - a.createdAt))
  }

  get(id: string): Promise<SpeechRecord | undefined> {
    return this.serial(async () => (await this.load()).find((r) => r.id === id))
  }

  async read(id: string): Promise<Uint8Array> {
    try {
      return await fsp.readFile(this.file(id))
    } catch (err) {
      if (err instanceof VoiceEngineError) throw err
      throw new VoiceEngineError('not-found', `no recording ${id}`)
    }
  }

  update(id: string, patch: Partial<Pick<SpeechRecord, 'favorite'>>): Promise<SpeechRecord | undefined> {
    return this.serial(async () => {
      const all = await this.load()
      const index = all.findIndex((r) => r.id === id)
      if (index < 0) return undefined
      all[index] = { ...all[index], ...patch }
      await this.save(all)
      return all[index]
    })
  }

  remove(id: string): Promise<void> {
    return this.serial(async () => {
      await fsp.rm(this.file(id), { force: true })
      await this.save((await this.load()).filter((r) => r.id !== id))
    })
  }
}
