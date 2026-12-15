/**
 * Local sound and music generation (the Lab's Music & SFX section): the types shared by the
 * engine (main process) and the renderer.
 *
 * The Stable Audio 3 family has one variant per use: `small-sfx` for sound effects, `small-music`
 * for music, and `medium` for both with more quality. The person picks the variant, and the
 * runtime loads that variant's GGUF files from the models folder.
 *
 * The weights and the runtime never enter the build: the person points the app at a folder with
 * both, and `<userData>/sound-gen/settings.json` remembers where.
 */

export type SoundVariant = 'small-sfx' | 'small-music' | 'medium'

export interface SoundModelSpec {
  id: SoundVariant
  name: string
  description: string
  /** Longest generation the section offers, in seconds. */
  maxDurationSeconds: number
  sampleRate: number
}

/** The variants of the family, in the order the picker shows them. */
export const SOUND_MODELS: readonly SoundModelSpec[] = [
  {
    id: 'small-sfx',
    name: 'Stable Audio 3 small-sfx',
    description: 'Sound effects, foley and short textures.',
    maxDurationSeconds: 120,
    sampleRate: 44100,
  },
  {
    id: 'small-music',
    name: 'Stable Audio 3 small-music',
    description: 'Music, loops and short jingles.',
    maxDurationSeconds: 120,
    sampleRate: 44100,
  },
  {
    id: 'medium',
    name: 'Stable Audio 3 medium',
    description: 'The same tasks with the larger model (more memory and time).',
    maxDurationSeconds: 120,
    sampleRate: 44100,
  },
]

/** What the composer sends when the person does not change a knob. */
export const SOUND_DEFAULTS = {
  durationSeconds: 8,
  steps: 8,
  maxSteps: 50,
  maxPrompt: 500,
} as const

/** What the setup check found missing; the setup card translates each one. */
export type SoundSetupIssue =
  | 'binary'
  | 'modelsDir'
  | 'dit'
  | 'autoencoder'
  | 'conditioner'
  | 'textEncoder'
  | 'tokenizer'

export interface SoundSetup {
  /** Absolute path of the runtime executable; null until chosen. */
  binaryPath: string | null
  /** Folder with the GGUF files; null until chosen. */
  modelsDir: string | null
  variant: SoundVariant
  /** The binary and the model files of the variant are there. */
  ready: boolean
  missing: SoundSetupIssue[]
}

export interface GenerateSoundRequest {
  prompt: string
  /** What to keep out ("no music, no voices"). */
  negativePrompt?: string
  durationSeconds?: number
  steps?: number
  seed?: number
  /** Classifier-free guidance scale; the runtime's default when absent. */
  cfgScale?: number
  origin?: 'lab' | 'chat'
}

export interface SoundRecord {
  id: string
  prompt: string
  negativePrompt?: string
  variant: SoundVariant
  /** Duration of the generated audio. */
  durationMs: number
  /** How long the generation took. */
  genMs: number
  seed: number
  steps: number
  cfgScale?: number
  createdAt: number
  origin: 'lab' | 'chat'
  favorite?: boolean
}

export type SoundJobStage = 'queued' | 'loading' | 'generating' | 'done' | 'cancelled' | 'error'

export interface SoundJobEvent {
  jobId: string
  stage: SoundJobStage
  record?: SoundRecord
  error?: string
}

export interface SoundEngineStatusInfo {
  running: boolean
  variant?: SoundVariant
}
