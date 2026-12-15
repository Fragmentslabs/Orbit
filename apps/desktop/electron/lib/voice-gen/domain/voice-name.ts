import { VOICE_NAME_MAX } from '@shared/voice-gen'
import { VoiceEngineError } from './errors'

export const DEFAULT_VOICE = 'default'

/**
 * A voice name is a file name on disk and a word the agent types, so it is kept to letters,
 * digits, `_`, `.` and `-` (anything else becomes `_`), without dots or underscores at the ends.
 */
export function cleanVoiceName(raw: string): string {
  return (raw ?? '')
    .trim()
    .replace(/[^\p{L}\p{N}_.-]+/gu, '_')
    .replace(/^[._]+|[._]+$/g, '')
    .slice(0, VOICE_NAME_MAX)
}

/** The name to register a voice under; throws when nothing usable is left or it is the reserved one. */
export function requireVoiceName(raw: string): string {
  const name = cleanVoiceName(raw)
  if (!name) throw new VoiceEngineError('invalid-request', 'the voice needs a name (letters, digits, _ . -)')
  if (name.toLowerCase() === DEFAULT_VOICE) throw new VoiceEngineError('invalid-request', `"${DEFAULT_VOICE}" is the model's own voice; choose another name`)
  return name
}

/** Is it the model's own voice (no reference)? */
export function isDefaultVoice(voice: string | undefined): boolean {
  return !voice || voice.trim() === '' || voice.trim().toLowerCase() === DEFAULT_VOICE
}
