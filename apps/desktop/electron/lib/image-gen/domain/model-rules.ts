import type { ImageFileRole, ImageModelFit, ImageModelSpec } from '@shared/image-gen'
import { pinningProblems } from '../../model-pinning'
import { assessRamFit } from '../../lab/fit'

/**
 * The rules a model declaration has to follow, in one place and with no I/O.
 *
 * The catalog that ships with the app and the file a user writes to try a model go through the
 * same function, so a bad entry is reported as readable sentences instead of failing later,
 * in the middle of a download or of a generation.
 */

const ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/
const FILE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

const GENERATOR_ROLES: ImageFileRole[] = ['checkpoint', 'diffusion', 'llm', 'llm_vision', 'vae', 'clip_l', 'clip_g', 't5xxl']

/** What is wrong with a model declaration (empty = it follows the rules). */
export function specProblems(spec: ImageModelSpec): string[] {
  const problems: string[] = []
  const at = (message: string) => problems.push(`${spec.id || '(no id)'}: ${message}`)

  if (!ID_RE.test(spec.id ?? '')) at(`id must match ${ID_RE}`)
  if (spec.kind !== 'generator' && spec.kind !== 'upscaler') at(`kind must be "generator" or "upscaler"`)
  if (!spec.engine) at('engine is required')
  if (!spec.name) at('name is required')
  if (!spec.license?.name) at('license.name is required')
  if (!(spec.requirements?.ramGb > 0)) at('requirements.ramGb must be positive')
  if (!Array.isArray(spec.files) || spec.files.length === 0) {
    at('at least one file is required')
    return problems
  }

  const names = new Set<string>()
  const roles = new Set<ImageFileRole>()
  for (const file of spec.files) {
    if (!FILE_NAME_RE.test(file.name ?? '')) at(`file name "${file.name}" must be a plain file name`)
    if (names.has(file.name)) at(`file name "${file.name}" is repeated`)
    names.add(file.name)
    if (roles.has(file.role)) at(`role "${file.role}" is used by more than one file`)
    roles.add(file.role)

    if (file.localPath) {
      if (!file.localPath.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(file.localPath)) {
        at(`localPath of "${file.name}" must be absolute`)
      }
    } else if (!file.url) {
      at(`"${file.name}" needs a url or a localPath`)
    } else {
      for (const problem of pinningProblems({ url: file.url, bytes: file.bytes, sha256: file.sha256 }, { allowMutableUrl: file.url.startsWith('https://github.com/') })) {
        at(`"${file.name}": ${problem}`)
      }
    }
  }

  if (spec.kind === 'generator') {
    const traits = spec.generator
    if (!traits) {
      at('a generator needs `generator` traits')
    } else {
      if (!(traits.nativeSize >= 64)) at('generator.nativeSize must be at least 64')
      if (!(traits.maxSize >= traits.nativeSize)) at('generator.maxSize must not be smaller than nativeSize')
      if (!(traits.sizeMultiple >= 1)) at('generator.sizeMultiple must be positive')
      if (!(traits.defaults?.steps >= 1)) at('generator.defaults.steps must be at least 1')
      if (!(traits.defaults?.guidance >= 0)) at('generator.defaults.guidance must not be negative')
      if (!traits.defaults?.sampler) at('generator.defaults.sampler is required')
    }
    if (!roles.has('checkpoint') && !roles.has('diffusion')) at('a generator needs a "checkpoint" or a "diffusion" file')
    if (roles.has('checkpoint') && roles.has('diffusion')) at('"checkpoint" and "diffusion" are exclusive')
    for (const role of roles) if (!GENERATOR_ROLES.includes(role)) at(`role "${role}" is not valid for a generator`)
  }

  if (spec.kind === 'upscaler') {
    if (!spec.upscaler) at('an upscaler needs `upscaler` traits')
    else if (!(Number.isInteger(spec.upscaler.scale) && spec.upscaler.scale >= 2)) at('upscaler.scale must be an integer >= 2')
    if (spec.files.length !== 1 || spec.files[0].role !== 'upscale') at('an upscaler has exactly one "upscale" file')
  }

  return problems
}

/** Bytes a person has to download for the model (files they already have do not count). */
export function downloadBytes(spec: ImageModelSpec): number {
  return spec.files.reduce((sum, file) => sum + (file.localPath ? 0 : file.bytes), 0)
}

/**
 * Does the model fit the machine? It is a hint for the screen, not a gate: the person can still
 * run a `too-heavy` model and find out for themselves, which is the point of a test bench.
 */
export function assessFit(spec: ImageModelSpec, totalMemGb: number): ImageModelFit {
  return assessRamFit(spec.requirements.ramGb, totalMemGb)
}
