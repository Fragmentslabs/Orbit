import type { EditInputs, EngineProgress, ModelFilePaths } from '../../ports/engine'
import type { ImageFileRole, ImageModelSpec } from '@shared/image-gen'
import type { ResolvedGeneration } from '../../domain/generation'
import { ImageEngineError } from '../../domain/errors'

/**
 * Everything that knows the vocabulary of `stable-diffusion.cpp`, as pure functions: which flag
 * carries which file, what the request body looks like, how its job states map to ours.
 * No process and no network here, so all of it is tested without the binary.
 */

/** The flag of the runtime for each role of a model file (in the order they are passed). */
const ROLE_FLAGS: Array<[ImageFileRole, string]> = [
  ['checkpoint', '-m'],
  ['diffusion', '--diffusion-model'],
  ['llm', '--llm'],
  ['llm_vision', '--llm_vision'],
  ['vae', '--vae'],
  ['clip_l', '--clip_l'],
  ['clip_g', '--clip_g'],
  ['t5xxl', '--t5xxl'],
]

/** Arguments of `sd-server` for a generator: its files, the local port and the model's own flags. */
export function serverArgs(model: ImageModelSpec, paths: ModelFilePaths, port: number): string[] {
  const args: string[] = []
  for (const file of model.files) {
    if (!paths[file.role]) throw new ImageEngineError('model-not-installed', `the file for "${file.role}" of ${model.id} is missing`)
  }
  for (const [role, flag] of ROLE_FLAGS) {
    const file = paths[role]
    if (file) args.push(flag, file)
  }
  args.push('--listen-ip', '127.0.0.1', '--listen-port', String(port))
  if (model.engineArgs) args.push(...model.engineArgs)
  return args
}

/** Arguments of `sd-cli` to enlarge one image with an ESRGAN-family model. */
export function upscaleArgs(model: ImageModelSpec, paths: ModelFilePaths, input: string, output: string): string[] {
  const weights = paths.upscale
  if (!weights) throw new ImageEngineError('model-not-installed', `the weights of ${model.id} are missing`)
  return ['-M', 'upscale', '--upscale-model', weights, '-i', input, '-o', output, ...(model.engineArgs ?? [])]
}

/** Body of `POST /sdcpp/v1/img_gen`. */
export function imgGenBody(generation: ResolvedGeneration, edit?: EditInputs): Record<string, unknown> {
  const b64 = (png: Uint8Array) => Buffer.from(png).toString('base64')
  return {
    ...(edit?.init ? { init_image: b64(edit.init), strength: edit.strength ?? 0.65 } : {}),
    ...(edit?.references.length ? { ref_images: edit.references.map(b64) } : {}),
    ...(edit?.mask ? { mask_image: b64(edit.mask) } : {}),
    prompt: generation.prompt,
    negative_prompt: generation.negativePrompt,
    width: generation.width,
    height: generation.height,
    seed: generation.seed,
    batch_count: 1,
    sample_params: {
      sample_method: generation.sampler,
      sample_steps: generation.steps,
      guidance: { txt_cfg: generation.guidance },
    },
    output_format: 'png',
  }
}

/** The part of a job (`GET /sdcpp/v1/jobs/{id}`) the adapter reads. Unknown fields are ignored. */
export interface SdJob {
  status: 'queued' | 'generating' | 'completed' | 'failed' | 'cancelled'
  progress?: { stage?: string; completed?: number | null; total?: number | null }
  result?: { images?: Array<{ b64_json?: string }> } | null
  error?: { code?: string; message?: string } | null
}

/**
 * Maps the runtime's stage to ours. Stages come and go between versions (the API says clients
 * must tolerate unknown ones), so anything unknown is reported as `loading` rather than dropped.
 */
export function mapProgress(job: SdJob): EngineProgress {
  const stage = job.progress?.stage ?? ''
  const completed = job.progress?.completed ?? undefined
  const total = job.progress?.total ?? undefined
  if (stage === 'sampling') return { stage: 'sampling', completed, total }
  if (stage === 'vae_encode' || stage === 'vae_decode' || stage === 'encoding') return { stage: 'decoding' }
  if (stage === 'upscaling') return { stage: 'upscaling', completed, total }
  return { stage: 'loading' }
}

/** First image of a completed job, as PNG bytes. */
export function firstImage(job: SdJob): Uint8Array {
  const b64 = job.result?.images?.[0]?.b64_json
  if (!b64) throw new ImageEngineError('engine-failed', 'the engine finished without returning an image')
  return new Uint8Array(Buffer.from(b64, 'base64'))
}
