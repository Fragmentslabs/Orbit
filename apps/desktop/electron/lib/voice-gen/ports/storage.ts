import type { LabDownloadProgress } from '@shared/lab'
import type {
  SpeechJobEvent,
  SpeechModelSpec,
  SpeechModelState,
  SpeechRecord,
  VoiceConsent,
  VoiceRecord,
} from '@shared/voice-gen'

/** Where the model declarations come from: the built-in catalog plus the user's own. */
export interface SpeechCatalogPort {
  list(): Promise<SpeechModelSpec[]>
  get(id: string): Promise<SpeechModelSpec | undefined>
}

/** Where the weights live: what is installed, how to get it, how to remove it. */
export interface SpeechModelStorePort {
  state(model: SpeechModelSpec): Promise<{ state: Exclude<SpeechModelState, 'downloading'>; receivedBytes: number }>
  /** Absolute path of the model file; rejects with `model-not-installed` when it is missing. */
  paths(model: SpeechModelSpec): Promise<{ model: string }>
  /** Resumable. Rejects with `cancelled` when the signal aborts (the partial stays for next time). */
  download(model: SpeechModelSpec, onProgress: (receivedBytes: number) => void, signal: AbortSignal): Promise<void>
  remove(model: SpeechModelSpec): Promise<void>
}

/** A voice to register: the converted reference plus what the person declared. */
export interface NewVoice {
  name: string
  /** Mono WAV the runtime reads. */
  wav: Uint8Array
  transcript: string
  referenceSeconds: number
  consent: VoiceConsent
  createdAt: number
}

/** The voices the person registered. The default voice of each model is not stored: it has no reference. */
export interface VoiceLibraryPort {
  list(): Promise<VoiceRecord[]>
  get(name: string): Promise<{ record: VoiceRecord; referencePath: string } | undefined>
  /** Replaces a voice of the same name. */
  add(voice: NewVoice): Promise<VoiceRecord>
  remove(name: string): Promise<void>
}

/** The recordings the engine has made. */
export interface SpeechLibraryPort {
  add(record: SpeechRecord, wav: Uint8Array): Promise<void>
  list(): Promise<SpeechRecord[]>
  get(id: string): Promise<SpeechRecord | undefined>
  read(id: string): Promise<Uint8Array>
  update(id: string, patch: Partial<Pick<SpeechRecord, 'favorite'>>): Promise<SpeechRecord | undefined>
  remove(id: string): Promise<void>
}

/** Turns any recording into the mono WAV a speech runtime takes as a reference. */
export interface AudioConverterPort {
  toReferenceWav(input: { bytes: Uint8Array; extension: string }): Promise<Uint8Array>
}

/** Where the engine announces what happens: the IPC layer implements it; tests collect it. */
export interface VoiceEventsPort {
  job(event: SpeechJobEvent): void
  download(progress: LabDownloadProgress): void
}

/** The licence acceptances the person gave (see `lab/license-ledger.ts`). */
export interface LicensePort {
  isAccepted(modelId: string, license: string): Promise<boolean>
  accept(modelId: string, license: string): Promise<unknown>
}
