import type { SpeechModelSpec } from '@shared/voice-gen'
import { pinningProblems } from '../../model-pinning'

const ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/
const FILE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/** What is wrong with a speech model declaration (empty = it follows the rules). */
export function specProblems(spec: SpeechModelSpec): string[] {
  const problems: string[] = []
  const at = (message: string) => problems.push(`${spec.id || '(no id)'}: ${message}`)

  if (!ID_RE.test(spec.id ?? '')) at(`id must match ${ID_RE}`)
  if (spec.kind !== 'tts') at('kind must be "tts"')
  if (!spec.engine) at('engine is required')
  if (!spec.family) at('family is required')
  if (!spec.name) at('name is required')
  if (!spec.license?.name) at('license.name is required')
  if (spec.license && spec.license.commercialUse === false && !spec.license.url) at('a non-commercial licence must link its text (license.url)')
  if (!(spec.requirements?.ramGb > 0)) at('requirements.ramGb must be positive')

  const speech = spec.speech
  if (!speech) {
    at('`speech` capabilities are required')
  } else {
    if (!(speech.sampleRate >= 8000)) at('speech.sampleRate must be at least 8000')
    if (speech.clone && !(speech.maxReferenceSeconds > 0)) at('a model that clones needs speech.maxReferenceSeconds')
    if (!Array.isArray(speech.languages) || speech.languages.length === 0) at('speech.languages must list at least one language')
    for (const lang of speech.verifiedLanguages ?? []) {
      if (!speech.languages.includes(lang)) at(`verified language "${lang}" is not in speech.languages`)
    }
    for (const [name, control] of Object.entries(speech.controls ?? {})) {
      if (control && !(control.min <= control.default && control.default <= control.max)) at(`controls.${name}: default must lie within min..max`)
    }
  }

  if (!Array.isArray(spec.files) || spec.files.length === 0) {
    at('at least one file is required')
    return problems
  }
  const names = new Set<string>()
  for (const file of spec.files) {
    if (file.role !== 'model') at(`file role "${file.role}" is not valid (use "model")`)
    if (!FILE_NAME_RE.test(file.name ?? '')) at(`file name "${file.name}" must be a plain file name`)
    if (names.has(file.name)) at(`file name "${file.name}" is repeated`)
    names.add(file.name)
    if (file.localPath) {
      if (!file.localPath.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(file.localPath)) at(`localPath of "${file.name}" must be absolute`)
    } else if (!file.url) {
      at(`"${file.name}" needs a url or a localPath`)
    } else {
      for (const problem of pinningProblems({ url: file.url, bytes: file.bytes, sha256: file.sha256 })) at(`"${file.name}": ${problem}`)
    }
  }
  if (spec.files.filter((f) => f.role === 'model').length !== 1) at('exactly one "model" file is required')
  return problems
}

/** Bytes a person has to download for the model (files they already have do not count). */
export function downloadBytes(spec: SpeechModelSpec): number {
  return spec.files.reduce((sum, file) => sum + (file.localPath ? 0 : file.bytes), 0)
}
