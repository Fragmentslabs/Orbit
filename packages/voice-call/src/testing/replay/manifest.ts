/** What a clip is about. Tags drive the scenario the battery plays and how the clip is scored. */
export const CLIP_TAGS = ['breath-pause', 'numbers', 'jargon', 'backchannel', 'interruption', 'long', 'short'] as const
export type ClipTag = (typeof CLIP_TAGS)[number]

/** One recorded (or synthetic) utterance and what the call is expected to do with it. */
export interface ClipEntry {
  readonly id: string
  /** WAV path relative to the manifest (PCM16 or float32, any sample rate, mono or stereo). */
  readonly file: string
  /** Reference transcript: what was actually said, pauses and markers removed. */
  readonly text: string
  readonly language: string
  /** How many separate turns the call should commit for this clip (backchannels: 0). */
  readonly expectedTurns: number
  readonly tags: readonly ClipTag[]
  readonly notes?: string
  /** Interruption and backchannel scenarios: how long the scripted agent reply lasts. */
  readonly agentReplyMs?: number
  /** Interruption and backchannel scenarios: how long after the agent starts talking the clip begins. */
  readonly interruptsAtMs?: number
}

export interface ClipManifest {
  readonly version: 1
  readonly clips: readonly ClipEntry[]
}

export type ManifestResult = { readonly ok: true; readonly manifest: ClipManifest } | { readonly ok: false; readonly errors: readonly string[] }

type Json = Record<string, unknown>

const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

function isRelativeWavPath(file: string): boolean {
  if (!/\.wav$/i.test(file)) return false
  if (file.startsWith('/') || file.startsWith('\\') || /^[a-zA-Z]:/.test(file)) return false
  return !file.split(/[\\/]/).includes('..')
}

function optionalNumber(entry: Json, key: string, where: string, errors: string[], min: number): number | undefined {
  const value = entry[key]
  if (value === undefined) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min) errors.push(`${where}: "${key}" must be a number >= ${min}`)
  else return value
  return undefined
}

function checkEntry(raw: unknown, index: number, ids: Set<string>, errors: string[]): ClipEntry | null {
  const where = `clips[${index}]`
  if (!isRecord(raw)) {
    errors.push(`${where}: must be an object`)
    return null
  }
  const before = errors.length
  const { id, file, text, language, expectedTurns, tags, notes } = raw
  if (typeof id !== 'string' || !/^[\w.-]+$/.test(id)) errors.push(`${where}: "id" must be a non-empty string of letters, digits, "_", "-" or "."`)
  else if (ids.has(id)) errors.push(`${where}: duplicate id "${id}"`)
  else ids.add(id)
  if (typeof file !== 'string' || !isRelativeWavPath(file)) errors.push(`${where}: "file" must be a relative .wav path without ".."`)
  if (typeof text !== 'string') errors.push(`${where}: "text" must be a string (empty for a cough)`)
  if (typeof language !== 'string' || language.trim() === '') errors.push(`${where}: "language" must be a non-empty string`)
  if (typeof expectedTurns !== 'number' || !Number.isInteger(expectedTurns) || expectedTurns < 0) errors.push(`${where}: "expectedTurns" must be an integer >= 0`)
  if (notes !== undefined && typeof notes !== 'string') errors.push(`${where}: "notes" must be a string`)
  const known: readonly string[] = CLIP_TAGS
  const validTags: ClipTag[] = []
  if (!Array.isArray(tags)) errors.push(`${where}: "tags" must be an array`)
  else {
    for (const tag of tags) {
      if (typeof tag === 'string' && known.includes(tag)) validTags.push(tag as ClipTag)
      else errors.push(`${where}: unknown tag ${JSON.stringify(tag)} (allowed: ${CLIP_TAGS.join(', ')})`)
    }
  }
  const agentReplyMs = optionalNumber(raw, 'agentReplyMs', where, errors, 1)
  const interruptsAtMs = optionalNumber(raw, 'interruptsAtMs', where, errors, 0)
  if (errors.length > before) return null
  const turns = expectedTurns as number
  if (validTags.includes('breath-pause') && turns !== 1) errors.push(`${where}: a "breath-pause" clip must expect exactly 1 turn`)
  if (validTags.includes('backchannel') && turns !== 0) errors.push(`${where}: a "backchannel" clip must expect 0 turns`)
  if (validTags.includes('interruption') && turns !== 1) errors.push(`${where}: an "interruption" clip must expect exactly 1 turn`)
  if (validTags.includes('backchannel') && validTags.includes('interruption')) errors.push(`${where}: "backchannel" and "interruption" are exclusive`)
  if (errors.length > before) return null
  return {
    id: id as string,
    file: file as string,
    text: text as string,
    language: language as string,
    expectedTurns: turns,
    tags: validTags,
    ...(typeof notes === 'string' ? { notes } : {}),
    ...(agentReplyMs !== undefined ? { agentReplyMs } : {}),
    ...(interruptsAtMs !== undefined ? { interruptsAtMs } : {}),
  }
}

/** Checks an already-parsed manifest by hand (no schema library) and reports every problem found. */
export function validateManifest(input: unknown): ManifestResult {
  if (!isRecord(input)) return { ok: false, errors: ['the manifest must be a JSON object'] }
  const errors: string[] = []
  if (input.version !== 1) errors.push('"version" must be 1')
  if (!Array.isArray(input.clips)) errors.push('"clips" must be an array')
  if (errors.length > 0) return { ok: false, errors }
  const ids = new Set<string>()
  const clips: ClipEntry[] = []
  ;(input.clips as unknown[]).forEach((raw, index) => {
    const entry = checkEntry(raw, index, ids, errors)
    if (entry) clips.push(entry)
  })
  return errors.length > 0 ? { ok: false, errors } : { ok: true, manifest: { version: 1, clips } }
}

/** Parses manifest JSON text and validates it. */
export function parseManifest(json: string): ManifestResult {
  try {
    return validateManifest(JSON.parse(json))
  } catch (error) {
    return { ok: false, errors: [`invalid JSON: ${error instanceof Error ? error.message : String(error)}`] }
  }
}

/** The kind of scenario a clip is played in. */
export type ScenarioKind = 'turn' | 'interruption' | 'backchannel'

export function scenarioOf(clip: Pick<ClipEntry, 'tags'>): ScenarioKind {
  if (clip.tags.includes('backchannel')) return 'backchannel'
  if (clip.tags.includes('interruption')) return 'interruption'
  return 'turn'
}
