/**
 * Local speech synthesis (the Lab's Voice section): the types shared by the engine (main
 * process) and the renderer.
 *
 * A speech model is declared as DATA in a catalog, with what it can do (`speech`): the screen and
 * the chat tools offer only those capabilities, so a model without cloning never shows a cloning
 * button and a model without tags never gets tags in the agent's prompt.
 *
 * The weights never enter the build: they are downloaded by the user to
 * `<userData>/voice-gen/models/<id>`.
 */
import type { LabLicense } from './lab'

export interface SpeechModelFile {
  /** What the file is for. Speech models are one GGUF today: `model`. */
  role: 'model'
  /** Name inside the model folder. */
  name: string
  /** Pinned origin: a HuggingFace `resolve/<commit>/...` URL. */
  url?: string
  bytes: number
  sha256?: string
  /** A file the person already has: used where it is, never copied, downloaded or deleted. */
  localPath?: string
}

export interface SpeechControl {
  min: number
  max: number
  default: number
}

/** The sampling knobs a model takes; one it does not list is not offered and not sent. */
export interface SpeechControls {
  temperature?: SpeechControl
  topP?: SpeechControl
  topK?: SpeechControl
  /** Upper bound of generated tokens (limits the length of one piece). */
  maxNewTokens?: SpeechControl
}

export interface SpeechCapabilities {
  /** Can speak with a voice cloned from a reference recording (+ its exact transcript). */
  clone: boolean
  /** Can build a voice from a text description (`instruct`: "female, young adult, low pitch"). */
  voiceDesign: boolean
  /** Non-verbal tags written inside the text (`[laughter]`). Empty = the text goes in plain. */
  nonVerbalTags: string[]
  /** Languages the model's documentation advertises, as language codes. */
  languages: string[]
  /** Languages the catalog author checked by listening. Never claim more than this in the UI. */
  verifiedLanguages: string[]
  /** Longest reference recording, in seconds (longer ones run the GPU out of memory). */
  maxReferenceSeconds: number
  /** Sample rate of the WAV the model returns. */
  sampleRate: number
  controls: SpeechControls
}

export interface SpeechModelSpec {
  /** Lower-case id, also the folder name. */
  id: string
  kind: 'tts'
  /** The adapter that runs it (`audiocpp`). */
  engine: string
  /** The runtime's name for the model family (`audio8_tts`, `omnivoice`). */
  family: string
  name: string
  description: string
  license: LabLicense
  files: SpeechModelFile[]
  requirements: { ramGb: number }
  speech: SpeechCapabilities
  origin?: 'builtin' | 'custom'
}

export type SpeechModelState = 'not-installed' | 'downloading' | 'installed'
export type SpeechModelFit = 'comfortable' | 'tight' | 'too-heavy'

export interface SpeechModelInfo {
  spec: SpeechModelSpec
  state: SpeechModelState
  receivedBytes: number
  /** What the person has to download. */
  totalBytes: number
  fit: SpeechModelFit
  /** The licence needs an explicit acceptance before the download, and it is not given yet. */
  needsAcceptance: boolean
  error?: string
}

/** What a person declared when registering a cloned voice. Stored with the voice. */
export interface VoiceConsent {
  /** `self` = the recording is the person's own voice; `authorized` = someone who agreed. */
  basis: 'self' | 'authorized'
  /** The exact declaration the person confirmed. */
  statement: string
  at: number
}

export interface VoiceRecord {
  /** Unique name; `default` is the model's own voice. */
  name: string
  kind: 'default' | 'cloned'
  /** Transcript of the reference (cloned only). */
  transcript?: string
  referenceSeconds?: number
  consent?: VoiceConsent
  createdAt: number
}

export interface CloneVoiceRequest {
  name: string
  /** The reference recording, base64 (any format the converter reads). */
  audioBase64: string
  /** Extension without the dot (`wav`, `mp3`, `m4a`, `webm`...), to help the converter. */
  extension: string
  /** The exact words spoken in the recording. */
  transcript: string
  consent: { basis: VoiceConsent['basis']; statement: string; accepted: boolean }
}

export interface SynthesizeRequest {
  /** Defaults to the first installed model. */
  modelId?: string
  text: string
  /** A voice name from the library; empty or `default` = the model's own. */
  voice?: string
  /** Language hint (code), when the model takes one. */
  language?: string
  /** Voice-design description (only for models with `voiceDesign`). */
  instruct?: string
  seed?: number
  temperature?: number
  topP?: number
  topK?: number
  /** Where it came from. */
  origin?: 'lab' | 'chat'
}

export interface SpeechRecord {
  id: string
  modelId: string
  text: string
  voice: string
  language?: string
  instruct?: string
  seed: number
  durationMs: number
  /** How long the synthesis took. */
  synthMs: number
  sampleRate: number
  createdAt: number
  origin: 'lab' | 'chat'
  favorite?: boolean
}

export type SpeechJobStage = 'queued' | 'loading' | 'synthesizing' | 'done' | 'cancelled' | 'error'

export interface SpeechJobEvent {
  jobId: string
  stage: SpeechJobStage
  record?: SpeechRecord
  error?: string
}

export interface SpeechEngineStatusInfo {
  running: boolean
  modelId?: string
}

export const VOICE_NAME_MAX = 48
