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
  error: null,
  latencyLine: null,
  attention: null,
})

/** Folds one main-process event into the view. Pure, so it is tested without React. */
export function reduceEvent(view: RealtimeView, event: CallEventMessage): RealtimeView {
  switch (event.type) {
    case "phase": {
      const listening = event.phase === "listening" || event.phase === "hearing"
      return { ...view, phase: event.phase, attention: listening ? null : view.attention, partial: event.phase === "thinking" ? "" : view.partial }
    }
    case "partial":
      return { ...view, partial: event.text }
    case "turn":
      return { ...view, heard: event.text, partial: "", sentences: [] }
    case "agent-sentence":
      return { ...view, sentences: [...view.sentences, captionText(event.displayText)] }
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
