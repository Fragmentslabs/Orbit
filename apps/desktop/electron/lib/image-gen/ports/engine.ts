import type { ImageFileRole, ImageModelSpec } from '@shared/image-gen'
import type { ResolvedGeneration } from '../domain/generation'

/**
 * The ports an image engine implements. The application layer depends on THESE interfaces and
 * never on a runtime: `stable-diffusion.cpp`, a Python helper, MLX or a cloud API are adapters
 * that satisfy the same contract, picked by the `engine` field of the model's declaration.
 *
 * The contract every adapter has to pass lives in `../contract/*.contract.ts`.
 */

/** Absolute path of each file of an installed model, by role. */
export type ModelFilePaths = Partial<Record<ImageFileRole, string>>

/** What an adapter can tell while it works. The application turns it into job events. */
export interface EngineProgress {
  stage: 'loading' | 'sampling' | 'decoding' | 'upscaling'
  /** Units done in the stage (sampling steps), when the runtime knows. */
  completed?: number
  total?: number
}

/**
 * The pictures of an edit, already prepared (sized for the model, mask included). Which of
 * them are filled depends on how the model edits (`ImageEditTraits.mode`): `instruct` models
 * get `references` (the picture being edited first); `img2img` models get `init` and `mask`.
 */
export interface EditInputs {
  /** The starting picture of an `img2img` edit (PNG). */
  init?: Uint8Array
  /** Reference pictures of an `instruct` edit (PNG), the one being edited first. */
  references: Uint8Array[]
  /** One-channel PNG, white = change (`img2img` only). */
  mask?: Uint8Array
  /** 0..1, how far an `img2img` edit moves away from `init`. */
  strength?: number
}

export interface GenerateInput {
  model: ImageModelSpec
  paths: ModelFilePaths
  generation: ResolvedGeneration
  /** Present = an edit; absent = text → image. */
  edit?: EditInputs
  /** Abort = stop as soon as the runtime allows and reject with a `cancelled` error. */
  signal: AbortSignal
  onProgress: (progress: EngineProgress) => void
}

export interface UpscaleInput {
  model: ImageModelSpec
  paths: ModelFilePaths
  /** The PNG to enlarge. */
  png: Uint8Array
  signal: AbortSignal
  onProgress: (progress: EngineProgress) => void
}

/** What an adapter hands back: PNG bytes. The size is read from the header by the application. */
export interface EngineImage {
  png: Uint8Array
}

export interface ImageGeneratorPort {
  /** The `engine` id of the models it runs. */
  readonly engine: string
  generate(input: GenerateInput): Promise<EngineImage>
  /** Gives back the memory (stops the runtime, unloads the model). Safe to call at any time. */
  release(): Promise<void>
}

export interface ImageUpscalerPort {
  readonly engine: string
  upscale(input: UpscaleInput): Promise<EngineImage>
  release(): Promise<void>
}
