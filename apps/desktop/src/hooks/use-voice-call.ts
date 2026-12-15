import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react"
import { VOICE_DEFAULTS } from "@shared/voice"
import type { WaveLevels } from "@/src/components/dictation-wave"
import { playStoppedCue } from "@/src/lib/capture-cue"
import { useDictation } from "@/src/hooks/use-dictation"
import { readTtsEngine, readTtsPrefs, useSpeak } from "@/src/hooks/use-speak"
import {
  callSpeech,
  captionIndexAt,
  captionLines,
  detectVoiceDelivery,
  isSpeech,
  isVoiceContinue,
  normalizeSpeech,
  trackNoise,
  speechText,
  takeSpeakable,
  turnEnded,
  type VoiceDelivery,
} from "@/src/lib/voice-call"
import { useAppSettings } from "@/src/stores/app-settings"
import { useSessionStatus, useSessionStore } from "@/src/stores/session-store"
import { useVoiceActivity } from "@/src/stores/voice-activity"

/**
 * Call mode: voice conversation in real time, in turns.
 *
 *   listening → the dictation captures with live text (preview); a silence of
 *               `voice.call.silenceMs` after some speech ends the turn.
 *   thinking  → the transcription goes as a message (with `voiceCall`, which asks the
 *               agent for a short, spoken answer).
 *   speaking  → the answer is read SENTENCE BY SENTENCE as it arrives in streaming; when
 *               the reading ends, it goes back to listening.
 *
 * Half-duplex on purpose: the microphone stays closed while the agent speaks,
 * otherwise it would hear its own voice through the speakers. To cut the speech, the
 * person taps "interrupt" (it goes back to listening right away).
 */

export type CallPhase = "listening" | "thinking" | "speaking"

interface ReplyState {
  /** When the message was sent: the answer is the assistant one created after it. */
  sentAt: number
  /** How far into the answer text has already gone to the speech. */
  offset: number
  /** The continuous speech of this answer has already been opened. */
  streaming: boolean
  /** The agent has already moved on to the tools: the narration from there on is not spoken. */
  toolSeen: boolean
  done: boolean
  /** Interrupted: the rest of the answer is not read. */
  ignore: boolean
  /** The turn is already busy: only after that does an `idle` mean "finished"
   *  (right after sending, the message may exist empty with the status still idle). */
  sawBusy: boolean
  /** How much of the answer this turn is read aloud (from the person's own words). */
  delivery: VoiceDelivery
}

const idleReply = (): ReplyState => ({ sentAt: 0, offset: 0, streaming: false, toolSeen: false, done: true, ignore: true, sawBusy: false, delivery: "digest" })

export function useVoiceCall({
  sessionId,
  submit,
}: {
  sessionId?: string
  /** Sends what was said; `false` = could not send it (the call ends). */
  submit: (text: string) => boolean
}) {
  const voice = useAppSettings((s) => (s.settings as unknown as { voice?: { call?: { silenceMs?: number } } }).voice)
  const silenceMs = voice?.call?.silenceMs ?? VOICE_DEFAULTS.call.silenceMs
  const ttsPrefs = useMemo(() => readTtsPrefs(voice), [voice])
  const ttsEngine = useMemo(() => readTtsEngine(voice), [voice])

  const [active, setActive] = useState(false)
  const [phase, setPhaseState] = useState<CallPhase>("listening")
  const [partial, setPartial] = useState("")
  const [heard, setHeard] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [muted, setMutedState] = useState(false)
  const mutedRef = useRef(false)

  const activeRef = useRef(false)
  const phaseRef = useRef<CallPhase>("listening")
  const vadRef = useRef({ heard: false, lastSpeechAt: 0, ending: false, noise: 0 })
  const levelsRef = useRef<WaveLevels>({ values: [], at: 0 })
  const replyRef = useRef<ReplyState>(idleReply())
  const submitRef = useRef(submit)
  submitRef.current = submit
  /** The rest of the last answer the voice did not say: offered as "read the rest" / "continue". */
  const [remainder, setRemainder] = useState("")
  const heldRef = useRef("")
  const setHeld = useCallback((text: string) => {
    heldRef.current = text
    setRemainder(text)
  }, [])

  const setPhase = useCallback((next: CallPhase) => {
    phaseRef.current = next
    setPhaseState(next)
  }, [])

  // The dictation callbacks need `listen`, which needs the dictation: the
  // round trip goes through refs (the dictation hook also keeps the callbacks in a ref).
  const listenRef = useRef<() => void>(() => {})
  const hangUpRef = useRef<() => void>(() => {})

  const onLevel = useCallback(
    (level: number) => {
      const levels = levelsRef.current
      levels.values.push(level)
      levels.at = performance.now()
      if (!activeRef.current || phaseRef.current !== "listening") return
      const vad = vadRef.current
      const now = performance.now()
      if (isSpeech(level, vad.heard, vad.noise)) {
        vad.heard = true
        vad.lastSpeechAt = now
      } else if (!vad.heard) {
        vad.noise = trackNoise(vad.noise, level)
      } else if (!vad.ending && turnEnded({ heardSpeech: vad.heard, lastSpeechAt: vad.lastSpeechAt, now, silenceMs })) {
        vad.ending = true
        void dictationRef.current.stop()
      }
    },
    [silenceMs],
  )

  const lastPartialRef = useRef("")
  const onPartial = useCallback((text: string) => {
    // Call ended: a late partial from a capture that was already cancelled.
    if (!activeRef.current) return
    setPartial(text)
    // Live text is proof of speech, even if the level stayed low: every
    // new word the engine recognizes postpones the end of the turn (low speech, drawn-out
    // sentence ending, breathing in the middle).
    if (text.trim() && text !== lastPartialRef.current) {
      const vad = vadRef.current
      vad.heard = true
      vad.lastSpeechAt = performance.now()
    }
    lastPartialRef.current = text
  }, [])

  // `speakLocal` is defined below; `onFinal` only runs after a turn, when it is already set.
  const speakLocalRef = useRef<(raw: string) => void>(() => {})

  const onFinal = useCallback(
    (text: string) => {
      if (!activeRef.current || phaseRef.current !== "listening") return
      const said = text.trim()
      setPartial("")
      // Nobody said anything usable: keep listening.
      if (!said) {
        setTimeout(() => listenRef.current(), 0)
        return
      }
      setHeard(said)
      // "continua" / "lê o resto": reads the rest of the last answer, with no new chat turn.
      const held = heldRef.current
      if (held && isVoiceContinue(said)) {
        setHeld("")
        replyRef.current = { sentAt: Date.now(), offset: 0, streaming: false, toolSeen: false, done: false, ignore: false, sawBusy: false, delivery: "all" }
        setPhase("thinking")
        speakLocalRef.current(held)
        return
      }
      setHeld("")
      replyRef.current = {
        sentAt: Date.now(),
        offset: 0,
        streaming: false,
        toolSeen: false,
        done: false,
        ignore: false,
        sawBusy: false,
        delivery: detectVoiceDelivery(said) ?? "digest",
      }
      setPhase("thinking")
      if (!submitRef.current(said)) hangUpRef.current()
    },
    [setPhase, setHeld],
  )

  // The "listening" cue plays once per call (first turn), not at every turn.
  const cuePlayedRef = useRef(false)
  const dictation = useDictation(
    { onPartial, onFinal, onLevel },
    {
      live: true,
      cue: (kind) => {
        // Only the start of the call, once: the stop cue is the hang-up's.
        if (kind !== "start" || cuePlayedRef.current) return false
        cuePlayedRef.current = true
        return true
      },
    },
  )
  const dictationRef = useRef(dictation)
  dictationRef.current = dictation

  const { speakStream, appendSpeech, endSpeech, trimSpeech, stop: stopSpeaking, speaking, segment, segSpokenText, beforeSegText, speechScript, audible } = useSpeak()

  const listen = useCallback(() => {
    if (!activeRef.current) return
    vadRef.current = { heard: false, lastSpeechAt: 0, ending: false, noise: 0 }
    lastPartialRef.current = ""
    levelsRef.current = { values: [], at: performance.now() }
    setPartial("")
    setPhase("listening")
    // Muted: the turn stays open but the capture is not started, so nothing is heard.
    if (!mutedRef.current) void dictationRef.current.start()
  }, [setPhase])
  listenRef.current = listen

  /** Mutes the microphone: drops the capture; turning it back on resumes listening if it is the person's turn. */
  const setMuted = useCallback(
    (next: boolean) => {
      mutedRef.current = next
      setMutedState(next)
      if (!activeRef.current) return
      if (next) {
        dictationRef.current.cancel()
        setPartial("")
      } else if (phaseRef.current === "listening") {
        listenRef.current()
      }
    },
    [],
  )

  /** The whole answer has already been said (or there was nothing to say): the turn goes back to the person. */
  const backToListening = useCallback(() => {
    const reply = replyRef.current
    reply.ignore = true
    reply.streaming = false
    listen()
  }, [listen])

  // The continuous speech finished playing (or failed): back to listening.
  const wasSpeakingRef = useRef(false)
  useEffect(() => {
    const reply = replyRef.current
    if (wasSpeakingRef.current && !speaking && activeRef.current && reply.streaming && !reply.ignore) backToListening()
    wasSpeakingRef.current = speaking
  }, [speaking, backToListening])

  // The answer arriving: cut it into sentences and attach it to the continuous speech — main generates
  // the next sentence while the previous one plays, with no silence between them.
  const messages = useSessionStore((s) => (sessionId ? s.messages[sessionId] : undefined))
  const status = useSessionStatus(sessionId)
  useEffect(() => {
    if (!active || phaseRef.current === "listening") return
    const reply = replyRef.current
    if (reply.ignore) return
    const message = messages
      ?.slice()
      .reverse()
      // Compaction writes the summary as an assistant message, created in the
      // middle of the turn and before the answer: it is not the answer and is not spoken.
      .find((item) => item.role === "assistant" && !item.summary && item.createdAt >= reply.sentAt)
    if (status === "submitted" || status === "streaming" || status === "fallback") reply.sawBusy = true
    const finished = reply.sawBusy && (status === "idle" || status === "error")
    if (!message) {
      // Failed before any answer: warns and gives the turn back.
      if (finished && status === "error") {
        setError("reply")
        reply.done = true
        backToListening()
      }
      return
    }
    // Speech policy (see `callSpeech`): the beginning of the answer goes right away;
    // with tools, the narration in the middle stays out and the final answer goes
    // when the turn ends.
    const speech = callSpeech(message, reply.delivery)
    const say = (raw: string) => {
      const spoken = speechText(raw)
      if (!spoken) return
      if (!reply.streaming) {
        reply.streaming = true
        setPhase("speaking")
        speakStream({ voice: ttsPrefs.voice, lang: ttsPrefs.lang, speed: ttsPrefs.speed, engine: ttsEngine })
      }
      appendSpeech(spoken)
    }
    if (!reply.toolSeen) {
      const { chunk, next } = takeSpeakable(speech.lead, reply.offset, finished && !speech.hasTool)
      reply.offset = next
      if (chunk) say(chunk)
    }
    if (speech.hasTool && !reply.toolSeen) {
      // Moved on to the tools: the waiting sentence stays (the one playing,
      // or the first one); the rest of what it narrated before — sometimes its own
      // reasoning — leaves the queue, generated or not. The subtitle follows the cut
      // because `useSpeak` drops the text of the sentences that left.
      reply.toolSeen = true
      if (reply.streaming) trimSpeech()
    }
    if (finished && !reply.done) {
      reply.done = true
      if (speech.hasTool && speech.final) say(speech.final)
      setHeld(speech.rest)
      // With the speech open, it ends when the rest plays (the effect above gives the
      // turn back); with nothing to say, the turn comes back right away.
      if (reply.streaming) endSpeech()
      else backToListening()
    }
  }, [active, messages, status, backToListening, setPhase, setHeld, speakStream, appendSpeech, endSpeech, trimSpeech, ttsPrefs, ttsEngine])

  // A turn the system started while the call went on (a computer task that finished): it is spoken
  // like an answer, instead of appearing on screen in silence. The microphone is set aside for it
  // and `backToListening` gives it back when the voice ends.
  const adoptedAtRef = useRef(0)
  useEffect(() => {
    if (!active || phaseRef.current !== "listening" || !replyRef.current.ignore) return
    if (status !== "submitted" && status !== "streaming") return
    const trigger = messages
      ?.slice()
      .reverse()
      .find((item) => item.role === "user")
    if (!trigger || trigger.origin !== "computer" || trigger.createdAt <= adoptedAtRef.current) return
    adoptedAtRef.current = trigger.createdAt
    dictationRef.current.cancel()
    replyRef.current = { sentAt: trigger.createdAt, offset: 0, streaming: false, toolSeen: false, done: false, ignore: false, sawBusy: true, delivery: "digest" }
    setPhase("thinking")
  }, [active, messages, status, setPhase])

  // The dictation failed in the middle of the call: end it showing the reason.
  useEffect(() => {
    if (active && dictation.error) {
      setError(dictation.error)
      hangUpRef.current()
    }
  }, [active, dictation.error])

  const start = useCallback(() => {
    if (activeRef.current) return
    activeRef.current = true
    mutedRef.current = false
    setMutedState(false)
    cuePlayedRef.current = false
    setActive(true)
    setError(null)
    setHeard("")
    setHeld("")
    replyRef.current = idleReply()
    // An error from a previous dictation would take the call down right at the start.
    dictationRef.current.dismissError()
    // Net: a capture that was left open (it should not have been) is discarded, otherwise
    // start() would reuse it — with the old text inside.
    dictationRef.current.cancel()
    useVoiceActivity.getState().setInCall(true)
    listen()
  }, [listen, setHeld])

  /** Cuts the speech (or the wait) and gives the turn back to the person. */
  const interrupt = useCallback(() => {
    if (!activeRef.current) return
    replyRef.current.ignore = true
    replyRef.current.streaming = false
    setHeld("")
    stopSpeaking()
    listen()
  }, [listen, setHeld, stopSpeaking])

  /**
   * Says a line produced here, without a chat turn (quick arithmetic, a command the local
   * router ran): the turn comes back to listening when the voice ends, like any answer.
   */
  const speakLocal = useCallback(
    (raw: string) => {
      if (!activeRef.current || phaseRef.current === "listening") return
      const spoken = speechText(raw)
      if (!spoken) {
        backToListening()
        return
      }
      const reply = replyRef.current
      reply.offset = 0
      reply.toolSeen = true
      reply.done = true
      reply.ignore = false
      reply.streaming = true
      reply.sawBusy = false
      setPhase("speaking")
      speakStream({ voice: ttsPrefs.voice, lang: ttsPrefs.lang, speed: ttsPrefs.speed, engine: ttsEngine })
      appendSpeech(spoken)
      endSpeech()
    },
    [appendSpeech, backToListening, endSpeech, setPhase, speakStream, ttsEngine, ttsPrefs],
  )
  speakLocalRef.current = speakLocal

  /** Reads the rest of the last answer aloud ("read the rest" button): no new chat turn. */
  const speakRemainder = useCallback(() => {
    const held = heldRef.current
    if (!held || !activeRef.current || phaseRef.current !== "listening") return
    setHeld("")
    replyRef.current = { sentAt: Date.now(), offset: 0, streaming: false, toolSeen: false, done: false, ignore: false, sawBusy: false, delivery: "all" }
    setPhase("thinking")
    speakLocalRef.current(held)
  }, [setHeld, setPhase])

  const hangUp = useCallback(() => {
    if (!activeRef.current) return
    activeRef.current = false
    mutedRef.current = false
    setMutedState(false)
    setActive(false)
    playStoppedCue()
    replyRef.current = idleReply()
    setHeld("")
    stopSpeaking()
    dictationRef.current.cancel()
    setPartial("")
    setPhase("listening")
    useVoiceActivity.getState().setInCall(false)
  }, [setPhase, setHeld, stopSpeaking])
  hangUpRef.current = hangUp

  // Left the screen in the middle of the call: turns everything off.
  useEffect(() => () => hangUpRef.current(), [])

  // The `end_call` tool (the agent heard "bye, Orbit") ends the conversation in
  // any window — including this one, which may be the main one or the overlay.
  // The event comes from main because the request is born from a tool, not from the UI.
  useEffect(() => {
    if (!window.ipcRenderer) return
    const wrapper = window.ipcRenderer.on("voice:hangup", () => hangUpRef.current())
    return () => window.ipcRenderer.off("voice:hangup", wrapper)
  }, [])

  // The speech subtitle follows the AUDIO, not the generation: the sentences already played
  // stay, and the one playing is revealed by the player clock. A 100 ms
  // tick is enough for the lines to come up along with the voice.
  const [, bumpSpeechFrame] = useReducer((frame: number) => frame + 1, 0)
  useEffect(() => {
    if (phase !== "speaking" || segment === null) return
    const timer = setInterval(bumpSpeechFrame, 100)
    return () => clearInterval(timer)
  }, [phase, segment])

  const saying = (() => {
    if (segment === null) return ""
    return [...beforeSegText(segment), segSpokenText(segment)].filter(Boolean).join(" ")
  })()

  // The two lines the panel shows: the one being said (the audio
  // point) and the next one, which has already been generated but has not played yet. The script has
  // the whole text, including that of the future sentences; `saying` gives the position.
  const caption = (() => {
    if (segment === null) return null
    const lines = captionLines(speechScript())
    if (lines.length === 0) return null
    const position = normalizeSpeech(saying).length
    const current = captionIndexAt(lines, position)
    const line = lines[current]
    return {
      lines: lines.map((entry) => entry.text),
      current,
      // How far into the current line the voice is, so a line that wraps keeps moving.
      progress: Math.min(1, Math.max(0, (position - line.start) / Math.max(1, line.end - line.start))),
    }
  })()

  return {
    active,
    phase,
    /** Live text of what the person is saying now. */
    partial,
    /** The person's last turn, as it was sent. */
    heard,
    /** What has already been said of the answer, up to the audio point — the subtitle position. */
    saying,
    /** The two subtitle lines: the current one and the next. */
    caption,
    /** Speaking, but with no sound at this instant: the agent is still working on the next sentence. */
    waiting: phase === "speaking" && !audible,
    error,
    levels: levelsRef,
    listening: dictation.listening || dictation.starting,
    muted,
    setMuted,
    start,
    interrupt,
    speakLocal,
    /** The rest of the last answer the voice did not say (empty when everything was read). */
    remainder,
    /** Reads that rest aloud with no new chat turn. */
    speakRemainder,
    hangUp,
    dismissError: useCallback(() => setError(null), []),
  }
}
