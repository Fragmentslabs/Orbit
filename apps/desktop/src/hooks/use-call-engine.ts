import type { CallTurnConfig } from "@/electron/lib/voice-call/protocol"
import { useVoiceCall } from "@/src/hooks/use-voice-call"
import { useRealtimeCall, useRealtimeEngineSelected } from "@/src/hooks/use-realtime-call"

type ClassicCall = ReturnType<typeof useVoiceCall>

/** What the call UI reads, whichever engine runs. The extras are inert in the classic call. */
export type CallView = Omit<ClassicCall, "start"> & {
  /** The realtime call needs the owner session when the host starts it before re-rendering. */
  start: (sessionId?: string) => void
  engine: "classic" | "realtime"
  hearing: boolean
  attention: "permission" | "question" | "other" | null
  debugLine: string | null
}

/**
 * Both engines are mounted (hooks cannot be conditional; the idle one does nothing) and the
 * `voice.call.engine` setting picks which one the UI talks to. Switching mid-call takes effect
 * at the next call because the idle engine of the other kind is never started.
 */
export function useCallEngine(props: {
  sessionId?: string
  submit: (text: string) => boolean
  /** The model the call answers with, when it is not the chat's own (the overlay's). */
  model?: { providerId: string; modelId: string } | null
  /** Options the realtime call's turns carry (the overlay's modes). */
  turn?: () => CallTurnConfig
}): CallView {
  const classic = useVoiceCall(props)
  const realtime = useRealtimeCall(props)
  const selected = useRealtimeEngineSelected()
  // A call that is already running keeps its engine even if the setting changes under it.
  const useRealtime = realtime.active || (selected && !classic.active)
  if (useRealtime) return realtime
  return { ...classic, engine: "classic", hearing: false, attention: null, debugLine: null }
}
