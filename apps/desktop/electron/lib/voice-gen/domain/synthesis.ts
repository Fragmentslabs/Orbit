import type { SpeechControl, SpeechModelSpec, SynthesizeRequest } from '@shared/voice-gen'
import { VoiceEngineError } from './errors'
import { isDefaultVoice, DEFAULT_VOICE } from './voice-name'

/** A request after it was checked against the model: everything defaulted, clamped and cleaned. */
export interface ResolvedSynthesis {
  text: string
  /** `default` or the name of a cloned voice. */
  voice: string
  language?: string
  instruct?: string
  seed: number
  /** Sampling knobs; absent when the model does not take them. */
  temperature?: number
  topP?: number
  topK?: number
  maxNewTokens?: number
}

/** Longest text of one request. Long scripts are the caller's to split: one piece = one sample's memory. */
export const MAX_TEXT_CHARS = 2000

function pick(control: SpeechControl | undefined, value: number | undefined, name: string, integer = false): number | undefined {
  if (!control) return undefined // the model has no such knob: ignored, not an error (the agent may pass it anyway)
  if (value === undefined || value === null || Number.isNaN(value)) return control.default
  if (value < control.min || value > control.max) {
    throw new VoiceEngineError('invalid-request', `"${name}" must be between ${control.min} and ${control.max}`)
  }
  return integer ? Math.round(value) : value
}

const TAG_RE = /\[[A-Za-z][A-Za-z-]*\]/g

/**
 * Removes the `[tag]`s the model does not know, so a stray "[laughter]" is not spoken aloud as
 * "laughter" by a model that has no such tag. Tags the model declares stay as they are.
 */
export function stripUnsupportedTags(text: string, supported: readonly string[]): string {
  const known = new Set(supported.map((tag) => tag.toLowerCase()))
  return text.replace(TAG_RE, (tag) => (known.has(tag.toLowerCase()) ? tag : ''))
}

export function resolveSynthesis(
  model: SpeechModelSpec,
  request: SynthesizeRequest,
  random: () => number = Math.random,
): ResolvedSynthesis {
  const { speech } = model
  const text = stripUnsupportedTags(request.text ?? '', speech.nonVerbalTags).replace(/\s+/g, ' ').trim()
  if (!text) throw new VoiceEngineError('invalid-request', 'the text is empty')
  if (text.length > MAX_TEXT_CHARS) {
    throw new VoiceEngineError('invalid-request', `the text has ${text.length} characters; send at most ${MAX_TEXT_CHARS} per request`)
  }

  const voice = isDefaultVoice(request.voice) ? DEFAULT_VOICE : (request.voice as string).trim()
  if (voice !== DEFAULT_VOICE && !speech.clone) {
    throw new VoiceEngineError('invalid-request', `${model.name} cannot speak with a cloned voice`)
  }

  const instruct = request.instruct?.trim() || undefined
  if (instruct) {
    if (!speech.voiceDesign) throw new VoiceEngineError('invalid-request', `${model.name} does not design voices from a description`)
    if (voice !== DEFAULT_VOICE) throw new VoiceEngineError('invalid-request', 'choose a cloned voice OR a voice description, not both')
  }

  const language = request.language?.trim().toLowerCase() || undefined
  const seed = request.seed !== undefined ? Math.trunc(request.seed) : Math.floor(random() * 2 ** 31)
  const { controls } = speech
  return {
    text,
    voice,
    language,
    instruct,
    seed,
    temperature: pick(controls.temperature, request.temperature, 'temperature'),
    topP: pick(controls.topP, request.topP, 'topP'),
    topK: pick(controls.topK, request.topK, 'topK', true),
    maxNewTokens: controls.maxNewTokens?.default,
  }
}
