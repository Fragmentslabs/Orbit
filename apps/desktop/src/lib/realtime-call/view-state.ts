import type { CallEventMessage, NeedsAttentionMessage } from "@/electron/lib/voice-call/protocol"

export type RealtimePhase = "idle" | "listening" | "hearing" | "thinking" | "speaking" | "ended"

export interface RealtimeView {
  phase: RealtimePhase
  /** Live text of what the person is saying. */
  partial: string
  /** The person's last committed turn. */
  heard: string
  /** Sentences of the current answer exactly as written (digits and symbols intact). */
  sentences: string[]
  /** Exact audio length of each sentence (same index), once its voice is ready. */
  durations: (number | undefined)[]
  /** What the voice did not say of the last answer: offered as "read the rest". */
  held: string
  /** Last fatal or reported error, already readable. */
  error: { code: string; message: string; fatal: boolean } | null
  latencyLine: string | null
  attention: NeedsAttentionMessage["kind"] | null
}

export const initialView = (): RealtimeView => ({
  phase: "idle",
  partial: "",
  heard: "",
  sentences: [],
  durations: [],
  held: "",
  error: null,
  latencyLine: null,
  attention: null,
})

/** Folds one main-process event into the view. Pure, so it is tested without React. */
export function reduceEvent(view: RealtimeView, event: CallEventMessage): RealtimeView {
  switch (event.type) {
    case "phase": {
      const listening = event.phase === "listening" || event.phase === "hearing"
      // A new answer is starting: sentences of the previous one (or of a "read the rest") do not belong to it.
      const fresh = event.phase === "thinking" ? { sentences: [], durations: [] } : {}
      return {
        ...view,
        ...fresh,
        phase: event.phase,
        attention: listening ? null : view.attention,
        partial: event.phase === "thinking" ? "" : view.partial,
      }
    }
    case "partial":
      return { ...view, partial: event.text }
    case "turn":
      return { ...view, heard: event.text, partial: "", sentences: [], durations: [], held: "" }
    case "held":
      return { ...view, held: event.text }
    case "agent-sentence":
      return { ...view, sentences: [...view.sentences, captionText(event.displayText)] }
    case "agent-sentence-audio": {
      const text = captionText(event.displayText)
      const at = view.sentences.findIndex((sentence, index) => sentence === text && view.durations[index] === undefined)
      if (at < 0) return view
      const durations = [...view.durations]
      durations[at] = event.durationMs
      return { ...view, durations }
    }
    case "interrupted":
      return { ...view, partial: "" }
    case "error":
      return { ...view, error: { code: event.code, message: event.message, fatal: event.fatal } }
    case "latency": {
      const ms = (v?: number) => (v === undefined ? "-" : `${Math.round(v)}`)
      return { ...view, latencyLine: `total ${ms(event.totalMs)} · endpointing ${ms(event.endpointingMs)} · agent ${ms(event.agentMs)} · voice ${ms(event.voiceMs)} ms` }
    }
    default:
      return view
  }
}

export function withAttention(view: RealtimeView, kind: NeedsAttentionMessage["kind"]): RealtimeView {
  return { ...view, attention: kind }
}

/** The classic call UI knows three phases: hearing counts as listening. */
export function classicPhase(phase: RealtimePhase): "listening" | "thinking" | "speaking" {
  return phase === "thinking" || phase === "speaking" ? phase : "listening"
}

export const CALL_DEBUG_KEY = "orbit.voice.debug"
/** Developer flag: `localStorage['orbit.voice.debug'] = '1'` shows the latency line in the call UI. */
export function callDebugEnabled(storage: Pick<Storage, "getItem"> | undefined = typeof localStorage === "undefined" ? undefined : localStorage): boolean {
  try {
    return storage?.getItem(CALL_DEBUG_KEY) === "1"
  } catch {
    return false
  }
}

/**
 * The caption is plain text: a model that slips a bit of Markdown into a spoken answer must not
 * show asterisks or backticks there (the chat message keeps what the model wrote).
 */
export function captionText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,!?;:]|$)/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim()
}

/** Speaking rate used for a sentence whose voice is not ready yet (~15 characters per second). */
const FALLBACK_MS_PER_CHAR = 65

/**
 * Which sentence is being SPOKEN and how far into it the voice is (0..1), from the playback clock. The audio
 * is queued in sentence order, so a sentence's start is the sum of the lengths before it. A length is exact
 * once its voice is ready; before that it is estimated from the characters, at the rate measured on the
 * sentences that already are.
 */
export function sentenceIndexAt(
  sentences: string[],
  durations: (number | undefined)[],
  playedMs: number,
): { index: number; progress: number } {
  if (sentences.length === 0) return { index: 0, progress: 0 }
  let knownMs = 0
  let knownChars = 0
  sentences.forEach((sentence, index) => {
    const ms = durations[index]
    if (ms !== undefined) {
      knownMs += ms
      knownChars += sentence.length
    }
  })
  const msPerChar = knownChars > 0 ? knownMs / knownChars : FALLBACK_MS_PER_CHAR
  let start = 0
  for (let index = 0; index < sentences.length; index++) {
    const length = durations[index] ?? sentences[index].length * msPerChar
    if (playedMs < start + length) {
      return { index, progress: length > 0 ? Math.min(1, Math.max(0, (playedMs - start) / length)) : 0 }
    }
    start += length
  }
  return { index: sentences.length - 1, progress: 1 }
}
