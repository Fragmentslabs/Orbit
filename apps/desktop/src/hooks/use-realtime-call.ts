import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import i18n from "i18next"
import { VOICE_DEFAULTS } from "@shared/voice"
import type { WaveLevels } from "@/src/components/dictation-wave"
import { resolveVoiceSttSettings } from "@/src/lib/dictation"
import { playListeningCue, playStoppedCue } from "@/src/lib/capture-cue"
import { AudioSession } from "@/src/lib/realtime-call/audio-session"
import { callDebugEnabled, classicPhase, initialView, reduceEvent, sentenceIndexAt, withAttention, type RealtimeView } from "@/src/lib/realtime-call/view-state"
import type { CallTurnConfig } from "@/electron/lib/voice-call/protocol"
import { voiceCallApi } from "@/src/lib/voice-call-ipc"
import { sessionModelFor } from "@/src/stores/session-model-prefs"
import { useAppSettings } from "@/src/stores/app-settings"
import { useVoiceActivity } from "@/src/stores/voice-activity"
import type { CallStartResult } from "@/electron/lib/voice-call/protocol"

/** Same public shape as `useVoiceCall` (the classic call), plus what only the realtime call knows. */
export function useRealtimeCall({
  sessionId,
  model,
  turn,
}: {
  sessionId?: string
  submit?: (text: string) => boolean
  model?: { providerId: string; modelId: string } | null
  /** Options every turn of the call carries (the overlay's modes); read when the call starts. */
  turn?: () => CallTurnConfig
}) {
  const settings = useAppSettings((s) => s.settings)
  const micDeviceId = resolveVoiceSttSettings(settings).micDeviceId
  const [active, setActive] = useState(false)
  const [view, setView] = useState<RealtimeView>(initialView)
  const [playback, setPlayback] = useState(0)
  const playbackRef = useRef(0)
  // The audio clock keeps counting across answers; each answer's caption measures from where it began.
  const baselineRef = useRef(0)
  const [error, setError] = useState<string | null>(null)
  const [muted, setMutedState] = useState(false)
  const activeRef = useRef(false)
  const audioRef = useRef<AudioSession | null>(null)
  const offRef = useRef<Array<() => void>>([])
  const levelsRef = useRef<WaveLevels>({ values: [], at: 0 })

  const teardown = useCallback(() => {
    for (const off of offRef.current.splice(0)) off()
    audioRef.current?.close()
    audioRef.current = null
    activeRef.current = false
    setActive(false)
    setMutedState(false)
    setView(initialView())
    useVoiceActivity.getState().setInCall(false)
  }, [])

  /** Mutes the microphone for the rest of the call (or until it is turned back on). */
  const setMuted = useCallback((next: boolean) => {
    audioRef.current?.setMuted(next)
    setMutedState(next)
  }, [])

  const hangUp = useCallback(() => {
    if (!activeRef.current) return
    playStoppedCue()
    void voiceCallApi.hangUp().catch(() => {})
    teardown()
  }, [teardown])

  // The host sets the owner session and starts in the same tick, before React re-renders, so
  // the `sessionId` this closure holds can still be stale: the caller passes the id explicitly.
  const start = useCallback((explicitSessionId?: string) => {
    const callSessionId = explicitSessionId ?? sessionId
    if (activeRef.current || !window.ipcRenderer) return
    if (!callSessionId) {
      setError(i18n.t("voice.call.realtime.noSession", { defaultValue: "No conversation to attach the call to." }))
      return
    }
    activeRef.current = true
    setActive(true)
    setError(null)
    setView(initialView())
    useVoiceActivity.getState().setInCall(true)
    levelsRef.current = { values: [], at: performance.now() }
    const audio = new AudioSession({
      onFrame: (frame) => voiceCallApi.sendAudio(frame.buffer as ArrayBuffer),
      onLevel: (level) => {
        levelsRef.current.values.push(level)
        levelsRef.current.at = performance.now()
      },
      sendAck: voiceCallApi.sendPlayback,
      onProgress: (playedMs) => {
        playbackRef.current = playedMs
        setPlayback(playedMs)
      },
    })
    audioRef.current = audio
    offRef.current.push(
      voiceCallApi.onAudioOut((m) => audio.enqueue(m)),
      voiceCallApi.onFlush((m) => audio.flush(m)),
      voiceCallApi.onNeedsAttention((m) => setView((v) => withAttention(v, m.kind))),
      voiceCallApi.onEvent((event) => {
        if (event.type === "turn" || (event.type === "phase" && event.phase === "thinking")) baselineRef.current = playbackRef.current
        setView((v) => reduceEvent(v, event))
        if (event.type === "error") setError(event.message)
        if (event.type === "phase" && event.phase === "ended") teardown()
      }),
    )
    void (async () => {
      try {
        // Opened inside the click: a context created later may start suspended and stay mute.
        await audio.open(micDeviceId, settings.voice?.call?.noiseSuppressor ?? null)
        const result: CallStartResult = await voiceCallApi.start({
          sessionId: callSessionId,
          language: undefined,
          // The overlay has its own model; a chat has the one chosen for it.
          model: model ?? sessionModelFor(callSessionId) ?? undefined,
          turn: turn?.(),
        })
        if (result.ok) {
          if (activeRef.current) playListeningCue()
        } else {
          setError(i18n.t(`voice.call.realtime.${result.code}`, { defaultValue: result.message }))
          teardown()
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
        void voiceCallApi.hangUp().catch(() => {})
        teardown()
      }
    })()
  }, [sessionId, model, turn, micDeviceId, settings.voice?.call?.noiseSuppressor, teardown])

  const interrupt = useCallback(() => {
    if (activeRef.current) voiceCallApi.interrupt()
  }, [])

  // Leaving the screen in the middle of the call turns everything off.
  const hangUpRef = useRef(hangUp)
  hangUpRef.current = hangUp
  useEffect(() => () => hangUpRef.current(), [])

  // The `end_call` tool (the agent heard "bye, Orbit") ends the conversation from main.
  useEffect(() => {
    if (!window.ipcRenderer) return
    const wrapper = window.ipcRenderer.on("voice:hangup", () => hangUpRef.current())
    return () => window.ipcRenderer.off("voice:hangup", wrapper)
  }, [])

  /** Reads the held rest of the last answer aloud; main clears it when the speech starts. */
  const speakRemainder = useCallback(() => {
    if (view.held) voiceCallApi.speak(view.held)
  }, [view.held])

  const speaking = view.phase === "speaking"
  const saying = view.sentences.join(" ")
  const caption = useMemo(
    // The sentences are queued ahead of the audio, so "now" comes from the playback clock: the caption
    // starts on the first sentence and goes up as the voice advances, instead of jumping to the last.
    () => {
      if (!speaking || view.sentences.length === 0) return null
      const { index, progress } = sentenceIndexAt(view.sentences, view.durations, Math.max(0, playback - baselineRef.current))
      return { lines: view.sentences, current: index, progress }
    },
    [speaking, view.sentences, view.durations, playback],
  )

  return {
    engine: "realtime" as const,
    active,
    phase: classicPhase(view.phase),
    /** True while the person is talking or the turn is still open. */
    hearing: view.phase === "hearing",
    partial: view.partial,
    heard: view.heard,
    saying,
    caption,
    waiting: false,
    error,
    levels: levelsRef,
    listening: active,
    /** The chat is waiting for an approval or an answer the call cannot take. */
    attention: view.attention,
    /** Last latency, only when the developer flag `localStorage['orbit.voice.debug']` is '1'. */
    debugLine: callDebugEnabled() ? view.latencyLine : null,
    muted,
    setMuted,
    start,
    interrupt,
    hangUp,
    /** Local answers in the realtime call are spoken by the main process; nothing to do here. */
    speakLocal: (_text: string) => {},
    /** What the voice did not say of the last answer: offered as "read the rest". */
    remainder: view.held,
    speakRemainder,
    dismissError: useCallback(() => setError(null), []),
  }
}

export type RealtimeCall = ReturnType<typeof useRealtimeCall>

/** Whether the settings pick the realtime engine. */
export function useRealtimeEngineSelected(): boolean {
  const engine = useAppSettings((s) => (s.settings as unknown as { voice?: { call?: { engine?: string } } }).voice?.call?.engine)
  return (engine ?? VOICE_DEFAULTS.call.engine) === "realtime"
}
