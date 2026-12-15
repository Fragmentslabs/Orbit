/**
 * The Lab: the native tab that groups the local-generation sections (Image, Voice,
 * Music & SFX, later Video). What every section shares lives here: the section ids, the
 * licence record, the activation settings and the shape of a download's progress.
 */

export type LabSectionId = 'image' | 'voice' | 'sounds'

/** Sections of the switcher, in order. The ones not in `LabSectionId` are announced, not usable. */
export const LAB_SECTIONS: readonly LabSectionId[] = ['image', 'voice', 'sounds']
export const LAB_UPCOMING_SECTIONS = ['video'] as const

export interface LabLicense {
  /** Short name as the origin states it ("apache-2.0", "cc-by-nc-4.0", ...). */
  name: string
  /** `'unknown'` = nobody checked it yet; never show a model as commercial-safe on a guess. */
  commercialUse: boolean | 'unknown'
  /** Where the full text is, shown next to the acceptance. */
  url?: string
  /** Extra terms worth showing (a second licence of a bundled component, ...). */
  notes?: string
}

/** Does using the model need the person's explicit acceptance before the download? */
export function licenseNeedsAcceptance(license: LabLicense): boolean {
  return license.commercialUse !== true
}

export interface LabSettings {
  /** Sections the person turned on; a section off shows an activation card and offers no chat tools. */
  activated: Record<LabSectionId, boolean>
}

export const DEFAULT_LAB_SETTINGS: LabSettings = {
  // Images were the tab's only content before the Lab existed: keep them on.
  activated: { image: true, voice: false, sounds: false },
}

/** What a model download reports, for every section. */
export interface LabDownloadProgress {
  modelId: string
  receivedBytes: number
  totalBytes: number
  /** The download ended (done, failed or cancelled); `error` says if it failed. */
  done: boolean
  error?: string
}
