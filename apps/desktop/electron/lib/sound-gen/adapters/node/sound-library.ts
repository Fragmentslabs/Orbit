import fsp from 'node:fs/promises'
import path from 'node:path'
import { SOUND_MODELS, type SoundRecord, type SoundSetup, type SoundSetupIssue } from '@shared/sound-gen'
import { readJson, writeJson } from '../../../lab/json-file'
import { DEFAULT_SOUND_SETTINGS, type SoundSettings, type SoundStorePort } from '../../ports/storage'

async function isFile(candidate: string): Promise<boolean> {
  try {
    return (await fsp.stat(candidate)).isFile()
  } catch {
    return false
  }
}

async function listDir(dir: string): Promise<string[] | null> {
  try {
    return await fsp.readdir(dir)
  } catch {
    return null
  }
}

/** The section's files on disk: `<userData>/sound-gen/{settings.json,history.json,audio/<id>.wav}`. */
export class NodeSoundLibrary implements SoundStorePort {
  constructor(private readonly dataDir: string) {}

  private get settingsFile(): string {
    return path.join(this.dataDir, 'settings.json')
  }

  private get historyFile(): string {
    return path.join(this.dataDir, 'history.json')
  }

  private get audioDir(): string {
    return path.join(this.dataDir, 'audio')
  }

  async settings(): Promise<SoundSettings> {
    const stored = await readJson<Partial<SoundSettings>>(this.settingsFile, {})
    return {
      binaryPath: typeof stored.binaryPath === 'string' && stored.binaryPath ? stored.binaryPath : null,
      modelsDir: typeof stored.modelsDir === 'string' && stored.modelsDir ? stored.modelsDir : null,
      variant: SOUND_MODELS.some((m) => m.id === stored.variant) ? stored.variant! : DEFAULT_SOUND_SETTINGS.variant,
    }
  }

  saveSettings(settings: SoundSettings): Promise<void> {
    return writeJson(this.settingsFile, settings)
  }

  async inspect(settings: SoundSettings): Promise<SoundSetup> {
    const missing: SoundSetupIssue[] = []
    if (!settings.binaryPath || !(await isFile(settings.binaryPath))) missing.push('binary')
    const entries = settings.modelsDir ? await listDir(settings.modelsDir) : null
    if (!entries) {
      missing.push('modelsDir')
    } else {
      const variant = settings.variant
      const has = (predicate: (name: string) => boolean) => entries.some((name) => name.endsWith('.gguf') && predicate(name))
      if (!has((name) => name.startsWith(`stable-audio-3-${variant}-dit-`))) missing.push('dit')
      if (!has((name) => name.startsWith(`stable-audio-3-${variant}-same-`))) missing.push('autoencoder')
      if (!has((name) => name.startsWith(`stable-audio-3-${variant}-conditioner-`))) missing.push('conditioner')
      if (!has((name) => name.startsWith('t5gemma-') && name.includes('encoder'))) missing.push('textEncoder')
      if (!has((name) => name.startsWith('t5gemma-') && name.includes('vocab'))) missing.push('tokenizer')
    }
    return {
      binaryPath: settings.binaryPath,
      modelsDir: settings.modelsDir,
      variant: settings.variant,
      ready: missing.length === 0,
      missing,
    }
  }

  async history(): Promise<SoundRecord[]> {
    const stored = await readJson<SoundRecord[]>(this.historyFile, [])
    return Array.isArray(stored) ? stored : []
  }

  saveHistory(records: SoundRecord[]): Promise<void> {
    return writeJson(this.historyFile, records)
  }

  async saveAudio(id: string, wav: Uint8Array): Promise<void> {
    await fsp.mkdir(this.audioDir, { recursive: true })
    await fsp.writeFile(path.join(this.audioDir, `${id}.wav`), wav)
  }

  async readAudio(id: string): Promise<Uint8Array> {
    return new Uint8Array(await fsp.readFile(path.join(this.audioDir, `${id}.wav`)))
  }

  async deleteAudio(id: string): Promise<void> {
    await fsp.rm(path.join(this.audioDir, `${id}.wav`), { force: true })
  }
}
