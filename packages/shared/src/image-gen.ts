/**
 * Local image generation: the types shared by the engine (main process) and the renderer.
 *
 * The engine is built around two kinds of model, both declared as DATA in a catalog:
 *
 *  - `generator`: text (and later reference images) → image;
 *  - `upscaler`: image → bigger image.
 *
 * A model says which `engine` runs it and which `role` each of its files plays; the engine
 * adapter turns that into whatever its runtime needs. Nothing in this file knows about a
 * concrete runtime, so a new model (or a new runtime) never changes these types.
 *
 * The weights never enter the build: they are downloaded by the user to
 * `<userData>/image-gen/models/<id>`.
 */

import type { LabLicense } from './lab'

export type ImageModelKind = 'generator' | 'upscaler'

/**
 * What a file is FOR. The adapter of the engine decides how each role reaches its runtime
 * (for `stable-diffusion.cpp`: `checkpoint` → `-m`, `diffusion` → `--diffusion-model`, ...).
 */
export type ImageFileRole =
  | 'checkpoint' // a single-file model (SD 1.5, SDXL Turbo, ...)
  | 'diffusion' // the diffusion transformer / unet of a split model
  | 'llm' // the language-model text encoder (Qwen3, ...)
  | 'llm_vision' // the vision projector (mmproj) of that encoder: lets it read reference images
  | 'vae'
  | 'clip_l'
  | 'clip_g'
  | 't5xxl'
  | 'upscale' // the weights of an upscaler

export interface ImageModelFile {
  role: ImageFileRole
  /** Name of the file inside the model folder (`<userData>/image-gen/models/<id>/<name>`). */
  name: string
  /** Pinned origin: a HuggingFace `resolve/<commit>/...` URL (see `model-pinning.ts`). */
  url?: string
  /** Exact size in bytes — checked at the end of the download and before the file is trusted. */
  bytes: number
  /** Required from 1 MB up. */
  sha256?: string
  /**
   * Absolute path of a file the user already has. The file is used where it is (never copied,
   * never downloaded, never deleted) — it is how a model gets tried before it enters the catalog.
   */
  localPath?: string
}

/** The licence record is the Lab's: the same shape for every section. */
export type ImageModelLicense = LabLicense

export interface ImageSamplingDefaults {
  steps: number
  /** Classifier-free guidance (`cfg_scale`); distilled/turbo models want 1. */
  guidance: number
  /** Runtime sampler name (`euler_a`, `euler`, ...). */
  sampler: string
}

export interface ImageGeneratorTraits {
  /**
   * The size used when a request does not ask for one: the catalog sets what is a good draft
   * for the model (fast enough to iterate), which may be smaller than the size it was trained at.
   */
  nativeSize: number
  /** Largest side the model should be asked for. */
  maxSize: number
  /** Width and height are snapped to a multiple of this. */
  sizeMultiple: number
  defaults: ImageSamplingDefaults
  /** Does the model use a negative prompt? (distilled models ignore it). */
  negativePrompt: boolean
  /** How prompts for this model are best written: full sentences, or short comma-separated tags. */
  promptStyle?: 'natural' | 'keywords'
  /** What the model can do with a picture as input; absent = text → image only. */
  edit?: ImageEditTraits
}

/**
 * How a model edits.
 *  - `instruct`: reference image(s) + an instruction ("make the scarf red") → a new image
 *    (FLUX Kontext, FLUX.2 Klein, Qwen-Image-Edit). No strength to tune.
 *  - `img2img`: the picture is the starting point and `strength` says how far to move away
 *    from it (Stable Diffusion family). Weaker, but it works with any model.
 */
export interface ImageEditTraits {
  mode: 'instruct' | 'img2img'
  /** How many pictures it accepts at once (the one being edited counts). */
  references: number
}

export interface ImageUpscalerTraits {
  /** Integer enlargement factor of the weights (4 for the ESRGAN x4 family). */
  scale: number
  /** What it was trained for — only a hint for the UI. */
  style?: 'photo' | 'illustration' | 'general'
}

export interface ImageModelRequirements {
  /** Peak memory while running, in GB (measured, not promised). */
  ramGb: number
}

export interface ImageModelSpec {
  /** Stable id; it is also the folder name. `[a-z0-9][a-z0-9._-]*`. */
  id: string
  kind: ImageModelKind
  /** Which engine adapter runs it (`sdcpp`, ...). */
  engine: string
  name: string
  description: string
  license: ImageModelLicense
  files: ImageModelFile[]
  requirements: ImageModelRequirements
  /** Extra flags for the runtime, passed through untouched (`--diffusion-fa`, ...). */
  engineArgs?: string[]
  generator?: ImageGeneratorTraits
  upscaler?: ImageUpscalerTraits
  /** `catalog`: shipped with the app. `custom`: declared by the user in `custom-models.json`. */
  origin?: 'catalog' | 'custom'
}

/** How well a model fits the machine. */
export type ImageModelFit = 'comfortable' | 'tight' | 'too-heavy'

export type ImageModelState = 'not-installed' | 'downloading' | 'installed'

export interface ImageModelInfo {
  spec: ImageModelSpec
  state: ImageModelState
  receivedBytes: number
  totalBytes: number
  fit: ImageModelFit
  /** Why the last download failed, when it did. */
  error?: string
}

export interface ImageDownloadProgress {
  modelId: string
  receivedBytes: number
  totalBytes: number
  done: boolean
  error?: string
}

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

export interface GenerateRequest {
  modelId: string
  prompt: string
  negativePrompt?: string
  /** Defaults to the model's native size. Snapped to the model's multiple. */
  width?: number
  height?: number
  steps?: number
  guidance?: number
  /** Omitted = random. */
  seed?: number
  /** What the person typed, when `prompt` was rewritten by the prompt assistant. */
  userPrompt?: string
  /** Present = edit a picture instead of starting from nothing. */
  edit?: ImageEditRequest
}

/** An edit is a generation with pictures attached; everything else about it is the same. */
export interface ImageEditRequest {
  /** The library image being edited. */
  imageId: string
  /** More pictures to take into account (style, a person, an object), from the library. */
  referenceIds?: string[]
  /** Base64 PNG, any size, white = what to change. Omitted = the whole picture. */
  mask?: string
  /** Pixels to add around the picture (in its own pixels); the new area becomes the mask. */
  expand?: { top: number; right: number; bottom: number; left: number }
  /** `img2img` models only, 0..1 (how far to move from the picture). */
  strength?: number
}

/**
 * Asks the person's chat model to turn what they typed into a prompt this image model
 * understands. A single turn with its own instructions: no chat history, no tools.
 */
export interface ImprovePromptRequest {
  /** The image model the prompt is for (its `promptStyle` and way of editing shape the result). */
  imageModelId: string
  /** What the person typed, in any language. */
  text: string
  mode: 'generate' | 'edit' | 'expand'
  /** The picture being edited: shown to the model when it can see, so it names things precisely. */
  imageId?: string
  /** The selection (base64 PNG, white = selected): it is shown tinted on the picture. */
  mask?: string
  /** A style to work in, as plain words (`watercolor, soft edges`). */
  style?: string
  /**
   * This request is picture `index` (from 0) of `total` made from the same words: each one is
   * written in its own turn, so the writer is told to take a different angle to keep them apart.
   */
  variation?: { index: number; total: number }
  /** The chat model that writes (the one selected in the composer). */
  writer: { providerId: string; modelId: string }
}

export type ImprovePromptResult =
  | { ok: true; prompt: string; usedVision: boolean }
  | { ok: false; message: string }

/** Puts a picture the person brought in the library, so it can be edited or used as reference. */
export interface ImportRequest {
  /** Base64 PNG (the renderer normalizes whatever the person dropped). */
  png: string
  name?: string
}

export interface UpscaleRequest {
  /** The upscaler model. */
  modelId: string
  /** The image in the library to enlarge. */
  imageId: string
}

// ---------------------------------------------------------------------------
// Library
// ---------------------------------------------------------------------------

export type ImageOrigin = 'generated' | 'upscaled' | 'edited' | 'imported'

export interface ImageRecord {
  id: string
  createdAt: number
  origin: ImageOrigin
  /** Prompt of the generation (an upscale keeps its parent's). */
  prompt: string
  negativePrompt?: string
  modelId: string
  seed?: number
  steps?: number
  guidance?: number
  width: number
  height: number
  /** How long the engine took, loading included. */
  durationMs: number
  /** The image an upscale or an edit came from. */
  parentId?: string
  /** What the person typed, when the prompt assistant rewrote it into `prompt`. */
  userPrompt?: string
  /** Pictures used as references besides `parentId` (the edited one), in the order they were attached. */
  referenceIds?: string[]
  /** `img2img` strength the edit was made with. */
  strength?: number
  /** File name inside the library folder. */
  file: string
  favorite?: boolean
}

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

export type ImageJobKind = 'generate' | 'upscale'

export type ImageJobStage = 'queued' | 'loading' | 'sampling' | 'decoding' | 'upscaling' | 'done' | 'error' | 'cancelled'

export interface ImageJobEvent {
  jobId: string
  kind: ImageJobKind
  stage: ImageJobStage
  /** Progress inside the stage, when the runtime reports it (sampling steps). */
  completed?: number
  total?: number
  /** Set on `done`. */
  record?: ImageRecord
  error?: string
}

/** Sizes a UI can offer without knowing the model. */
export type ImageAspect = '1:1' | '3:2' | '2:3' | '4:3' | '3:4' | '16:9' | '9:16' | '4:5' | '5:4' | '21:9'
