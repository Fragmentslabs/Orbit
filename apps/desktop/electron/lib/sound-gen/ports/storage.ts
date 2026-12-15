import type { SoundJobEvent, SoundRecord, SoundSetup, SoundVariant } from '@shared/sound-gen'

/** What the person chose in the setup card; remembered between sessions. */
export interface SoundSettings {
  binaryPath: string | null
  modelsDir: string | null
  variant: SoundVariant
}

export const DEFAULT_SOUND_SETTINGS: SoundSettings = {
  binaryPath: null,
  modelsDir: null,
  variant: 'small-sfx',
}

/** Where the settings, the history and the generated WAVs live (an adapter over the disk). */
export interface SoundStorePort {
  settings(): Promise<SoundSettings>
  saveSettings(settings: SoundSettings): Promise<void>
  /** Reads the disk: is the runtime there, and are the model's files in the folder? */
  inspect(settings: SoundSettings): Promise<SoundSetup>
  history(): Promise<SoundRecord[]>
  saveHistory(records: SoundRecord[]): Promise<void>
  saveAudio(id: string, wav: Uint8Array): Promise<void>
  readAudio(id: string): Promise<Uint8Array>
  deleteAudio(id: string): Promise<void>
}

/** How the section talks to the open windows. */
export interface SoundEventsPort {
  job(event: SoundJobEvent): void
}
