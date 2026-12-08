/**
 * Tunable behaviour of a call. Every number here is a trade-off the person feels, so each one is
 * documented with what it costs when raised or lowered.
 */
export interface CallConfig {
  /** Language of the conversation ("pt", "en"); omitted means detect per turn. */
  readonly language?: string
  /** Names the recogniser should favour (project names, people, jargon). */
  readonly vocabulary: readonly string[]

  readonly endpointing: {
    /**
     * Silence that closes a speech segment. Too low and a breath splits a sentence; too high and
     * every answer waits longer.
     */
    readonly minSilenceMs: number
    /** Longest silence a turn can sit in before it is committed even if it sounds unfinished. */
    readonly maxSilenceMs: number
    /**
     * When new speech starts this soon after a turn was committed, the turn is reopened and the
     * pieces are merged instead of becoming a second turn that cuts the first answer.
     */
    readonly mergeWindowMs: number
    /** Extra silence required when the transcript looks unfinished (ends in a conjunction, comma...). */
    readonly unfinishedExtraMs: number
  }

  readonly interruption: {
    /** Let the person cut the agent off by talking. */
    readonly enabled: boolean
    /** How long speech must last, while the agent talks, before it counts as an interruption. */
    readonly minSpeechMs: number
    /** Minimum recognised words for it to count (filters "uh-huh" and coughs). 0 disables the check. */
    readonly minWords: number
  }

  readonly speech: {
    /** Longest text sent to the voice in one request; longer sentences are split at clauses. */
    readonly maxChunkChars: number
    /** How many sentences may be synthesised ahead of the one that is playing. */
    readonly prefetch: number
  }
}

export function defaultCallConfig(): CallConfig {
  return {
    vocabulary: [],
    endpointing: {
      minSilenceMs: 700,
      maxSilenceMs: 2500,
      mergeWindowMs: 1200,
      unfinishedExtraMs: 600,
    },
    interruption: {
      enabled: true,
      minSpeechMs: 350,
      minWords: 2,
    },
    speech: {
      maxChunkChars: 160,
      prefetch: 1,
    },
  }
}

/** A `CallConfig` where every section and every field is optional. */
export interface CallConfigOverrides {
  readonly language?: string
  readonly vocabulary?: readonly string[]
  readonly endpointing?: Partial<CallConfig['endpointing']>
  readonly interruption?: Partial<CallConfig['interruption']>
  readonly speech?: Partial<CallConfig['speech']>
}

/** Fills whatever `overrides` leaves out with the defaults. `Partial<CallConfig>` is accepted. */
export function resolveCallConfig(overrides: CallConfigOverrides = {}): CallConfig {
  const defaults = defaultCallConfig()
  return {
    language: overrides.language ?? defaults.language,
    vocabulary: overrides.vocabulary ?? defaults.vocabulary,
    endpointing: { ...defaults.endpointing, ...overrides.endpointing },
    interruption: { ...defaults.interruption, ...overrides.interruption },
    speech: { ...defaults.speech, ...overrides.speech },
  }
}
