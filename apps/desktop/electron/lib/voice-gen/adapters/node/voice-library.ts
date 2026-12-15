import fsp from 'node:fs/promises'
import path from 'node:path'
import type { VoiceRecord } from '@shared/voice-gen'
import { cleanVoiceName } from '../../domain/voice-name'
import type { NewVoice, VoiceLibraryPort } from '../../ports/storage'

/**
 * The voices on disk: `<root>/<name>.wav` (the reference, mono 24 kHz) and `<name>.json` (the
 * `VoiceRecord`: transcript, length and the person's declaration). The name is the file name,
 * so it goes through `cleanVoiceName` and anything that would not survive it is refused.
 */
export class NodeVoiceLibrary implements VoiceLibraryPort {
  constructor(private readonly root: string) {}

  private safe(name: string): string | null {
    const clean = cleanVoiceName(name)
    return clean && clean === name ? clean : null
  }

  private wavPath(name: string): string {
    return path.join(this.root, `${name}.wav`)
  }

  private jsonPath(name: string): string {
    return path.join(this.root, `${name}.json`)
  }

  async list(): Promise<VoiceRecord[]> {
    let files: string[]
    try {
      files = await fsp.readdir(this.root)
    } catch {
      return []
    }
    const records: VoiceRecord[] = []
    for (const file of files.filter((f) => f.endsWith('.json'))) {
      try {
        const record = JSON.parse(await fsp.readFile(path.join(this.root, file), 'utf8')) as VoiceRecord
        // A record without its recording is a leftover: it cannot be used.
        await fsp.access(this.wavPath(record.name))
        records.push(record)
      } catch {
        // skipped
      }
    }
    return records
  }

  async get(name: string): Promise<{ record: VoiceRecord; referencePath: string } | undefined> {
    const clean = this.safe(name)
    if (!clean) return undefined
    try {
      const record = JSON.parse(await fsp.readFile(this.jsonPath(clean), 'utf8')) as VoiceRecord
      await fsp.access(this.wavPath(clean))
      return { record, referencePath: this.wavPath(clean) }
    } catch {
      return undefined
    }
  }

  async add(voice: NewVoice): Promise<VoiceRecord> {
    const name = this.safe(voice.name)
    if (!name) throw new Error(`invalid voice name: ${voice.name}`)
    const record: VoiceRecord = {
      name,
      kind: 'cloned',
      transcript: voice.transcript,
      referenceSeconds: voice.referenceSeconds,
      consent: voice.consent,
      createdAt: voice.createdAt,
    }
    await fsp.mkdir(this.root, { recursive: true })
    await fsp.writeFile(this.wavPath(name), voice.wav)
    await fsp.writeFile(this.jsonPath(name), JSON.stringify(record, null, 2))
    return record
  }

  async remove(name: string): Promise<void> {
    const clean = this.safe(name)
    if (!clean) return
    await fsp.rm(this.wavPath(clean), { force: true })
    await fsp.rm(this.jsonPath(clean), { force: true })
  }
}
