/**
 * Vocabulary hint for the voice call: a transcription engine mangles proper nouns
 * first, so the prompt lists the ones the model can know (the user's name and the
 * open project) and lets it correct a mishearing against them.
 */

export interface VoiceCallContext {
  /** The name the user told the agent (Preferences → General), if any. */
  userName?: string | null
  /** The main working folder of the chat, if any. */
  directory?: string | null
  /** Extra names worth listing (recent file names, for example). */
  extraTerms?: readonly string[]
}

const MAX_TERMS = 8
const MAX_TERM_LENGTH = 48

/** Last segment of a path, accepting both separators and trailing slashes. */
function folderName(directory: string): string {
  const parts = directory.split(/[\\/]+/).filter(Boolean)
  return parts[parts.length - 1] ?? ''
}

function clean(term: string | null | undefined): string {
  return (term ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * One short line for the system prompt, or '' when nothing is known.
 * Terms are de-duplicated (case-insensitive) and capped so the line stays small.
 */
export function voiceCallContextLine(context: VoiceCallContext): string {
  const candidates = [
    clean(context.userName),
    context.directory ? clean(folderName(context.directory)) : '',
    ...(context.extraTerms ?? []).map(clean),
  ]
  const seen = new Set<string>()
  const terms: string[] = []
  for (const term of candidates) {
    if (!term || term.length > MAX_TERM_LENGTH) continue
    const key = term.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    terms.push(term)
    if (terms.length >= MAX_TERMS) break
  }
  if (terms.length === 0) return ''
  return `Names likely to be misheard by the transcription, so match near-sounding words against them: ${terms.join(', ')}.`
}
