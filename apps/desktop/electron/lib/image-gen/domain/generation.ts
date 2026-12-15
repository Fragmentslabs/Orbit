import type { GenerateRequest, ImageAspect, ImageModelSpec } from '@shared/image-gen'
import { ImageEngineError } from './errors'

/** A generation with every default filled in and every value checked: what an adapter receives. */
export interface ResolvedGeneration {
  prompt: string
  /** Empty when the model does not use one. */
  negativePrompt: string
  width: number
  height: number
  steps: number
  guidance: number
  sampler: string
  seed: number
}

const MAX_PROMPT_CHARS = 4000
const MAX_STEPS = 150
const MAX_GUIDANCE = 30
const MAX_SEED = 2 ** 31 - 1

/** Rounds to the nearest multiple, never below one multiple. */
export function snapToMultiple(value: number, multiple: number): number {
  return Math.max(multiple, Math.round(value / multiple) * multiple)
}

function resolveSide(name: string, value: number | undefined, fallback: number, multiple: number, max: number): number {
  const raw = value ?? fallback
  if (!Number.isFinite(raw) || raw <= 0) throw new ImageEngineError('invalid-request', `${name} must be a positive number`)
  const snapped = snapToMultiple(raw, multiple)
  if (snapped > max) throw new ImageEngineError('invalid-request', `${name} ${snapped} is above the model's maximum of ${max}`)
  return snapped
}

/**
 * Turns a request into the values an adapter runs, using the model's own defaults. The same
 * request therefore means "a good image from THIS model" whatever the model is: a turbo model
 * gets its 4 steps and guidance 1, a classic one its 20 steps and guidance 7.
 */
export function resolveGeneration(
  spec: ImageModelSpec,
  request: GenerateRequest,
  random: () => number = Math.random,
): ResolvedGeneration {
  const traits = spec.generator
  if (spec.kind !== 'generator' || !traits) {
    throw new ImageEngineError('invalid-request', `${spec.id} is not an image generator`)
  }
  const prompt = (request.prompt ?? '').trim()
  if (!prompt) throw new ImageEngineError('invalid-request', 'the prompt is empty')
  if (prompt.length > MAX_PROMPT_CHARS) {
    throw new ImageEngineError('invalid-request', `the prompt is longer than ${MAX_PROMPT_CHARS} characters`)
  }

  const steps = request.steps ?? traits.defaults.steps
  if (!Number.isInteger(steps) || steps < 1 || steps > MAX_STEPS) {
    throw new ImageEngineError('invalid-request', `steps must be an integer from 1 to ${MAX_STEPS}`)
  }
  const guidance = request.guidance ?? traits.defaults.guidance
  if (!Number.isFinite(guidance) || guidance < 0 || guidance > MAX_GUIDANCE) {
    throw new ImageEngineError('invalid-request', `guidance must be a number from 0 to ${MAX_GUIDANCE}`)
  }
  let seed = request.seed
  if (seed === undefined) seed = Math.floor(random() * MAX_SEED)
  if (!Number.isInteger(seed) || seed < 0 || seed > MAX_SEED) {
    throw new ImageEngineError('invalid-request', `seed must be an integer from 0 to ${MAX_SEED}`)
  }

  return {
    prompt,
    negativePrompt: traits.negativePrompt ? (request.negativePrompt ?? '').trim() : '',
    width: resolveSide('width', request.width, traits.nativeSize, traits.sizeMultiple, traits.maxSize),
    height: resolveSide('height', request.height, traits.nativeSize, traits.sizeMultiple, traits.maxSize),
    steps,
    guidance,
    sampler: traits.defaults.sampler,
    seed,
  }
}

const ASPECT_RATIOS: Record<ImageAspect, [number, number]> = {
  '1:1': [1, 1],
  '3:2': [3, 2],
  '2:3': [2, 3],
  '4:3': [4, 3],
  '3:4': [3, 4],
  '16:9': [16, 9],
  '9:16': [9, 16],
  '4:5': [4, 5],
  '5:4': [5, 4],
  '21:9': [21, 9],
}

/**
 * Width and height for an aspect ratio, keeping the LONGEST side at `longSide` (the model's
 * native size by default) so the amount of work stays about what the model was trained for.
 */
export function sizeForAspect(aspect: ImageAspect, longSide: number, multiple: number): { width: number; height: number } {
  const [w, h] = ASPECT_RATIOS[aspect]
  const long = snapToMultiple(longSide, multiple)
  const short = snapToMultiple((long * Math.min(w, h)) / Math.max(w, h), multiple)
  return w >= h ? { width: long, height: short } : { width: short, height: long }
}

/** Width and height of a PNG, read from its header (so adapters only have to return bytes). */
export function pngSize(png: Uint8Array): { width: number; height: number } {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (png.length < 24 || signature.some((byte, i) => png[i] !== byte)) {
    throw new ImageEngineError('engine-failed', 'the engine did not return a PNG')
  }
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}
