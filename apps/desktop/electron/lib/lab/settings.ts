import { DEFAULT_LAB_SETTINGS, LAB_SECTIONS, type LabSectionId, type LabSettings } from '@shared/lab'
import { readJson, writeJson } from './json-file'

/**
 * Which Lab sections the person turned on (an older file may still carry a `hidden` field: ignored). A section is optional:
 * it is activated on first use, and only an activated section offers chat tools.
 */
export class LabSettingsStore {
  private cache: LabSettings | null = null

  constructor(private readonly file: string) {}

  async get(): Promise<LabSettings> {
    if (this.cache) return this.cache
    const stored = await readJson<Partial<LabSettings>>(this.file, {})
    const activated = { ...DEFAULT_LAB_SETTINGS.activated }
    for (const id of LAB_SECTIONS) if (typeof stored.activated?.[id] === 'boolean') activated[id] = stored.activated[id]
    this.cache = { activated }
    return this.cache
  }

  async setActivated(section: LabSectionId, activated: boolean): Promise<LabSettings> {
    const current = await this.get()
    return this.save({ ...current, activated: { ...current.activated, [section]: activated } })
  }

  async isActivated(section: LabSectionId): Promise<boolean> {
    return (await this.get()).activated[section]
  }

  private async save(next: LabSettings): Promise<LabSettings> {
    this.cache = next
    await writeJson(this.file, next)
    return next
  }
}
