import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  DICTATION_CHUNK_FRAMES,
  DICTATION_MAX_PREPARE_FRAMES,
  DICTATION_MIN_RETRY_FRAMES,
  DICTATION_SAMPLE_RATE,
  PCM_WORKLET_PROCESSOR,
  concatPcm,
  dictationSupported,
  pcm16ToBase64,
  pcmLevel,
  pcmWorkletUrl,
  resolveVoiceSttSettings,
  splitPcm,
  type VoiceSttSettings,
} from "@/src/lib/dictation"
import { playListeningCue, playStoppedCue } from "@/src/lib/capture-cue"
import { useAppSettings } from "@/src/stores/app-settings"
import { useVoiceActivity } from "@/src/stores/voice-activity"

/**
 * Voice dictation in the input: opens the microphone, sends the audio as PCM16 to the
 * engine in main and returns the text (provisional and final).
 *
 * The IPC contract is fixed and lives in the main process:
 *   invoke "voice:stt:start" { engine, modelId?, language?, sampleRate, threads?, live } -> { id }
 *   invoke "voice:stt:push"  { id, pcm: base64 PCM16 }
 *   invoke "voice:stt:stop"  { id } -> { text, audioMs, ms }
 *   invoke "voice:stt:cancel" { id }
 *   event "voice:stt:partial" -> { id, text }
 *
 * The microphone opens FIRST, in the click, and the audio is buffered in memory while the
 * engine session (model load) is still starting; when the session is ready the backlog goes
 * out in order, then the live audio follows. Nothing said before the model is ready is lost,
 * and if the engine fails the whole audio is kept so the person can retry without speaking
 * again (see `retry`).
 *
 * Two rules the voice lab paid to learn (vozlab §13/§14):
 * the microphone is always released and the AudioContext always closed, whatever
 * happens in the middle of the capture; and the AudioContext is created inside the user
 * gesture, otherwise on some engines it starts suspended and the graph never runs.
 */

const CHANNELS = {
  start: "voice:stt:start",
  push: "voice:stt:push",
  stop: "voice:stt:stop",
  cancel: "voice:stt:cancel",
  partial: "voice:stt:partial",
} as const

/** Waits for the worklet `flush` when the button is released: without it the rest of the
 *  1024-frame block (~64 ms) would stay in the processor and the last syllable would be lost. */
const FLUSH_WAIT_MS = 40

interface Capture {
  /** Engine session id; `null` while the model is still loading (audio is being buffered). */
  sessionId: string | null
  /** Settles when the engine session is ready (id) or failed. Never left unhandled. */
  session: Promise<string>
  ctx: AudioContext
  stream: MediaStream
  source: MediaStreamAudioSourceNode
  node: AudioWorkletNode
  sink: GainNode
  /** Worklet blocks not sent yet (they wait here until the session exists). */
  pending: Int16Array[]
  frames: number
  /** EVERYTHING captured, kept until the text arrives — it is what makes "try again" possible. */
  all: Int16Array[]
  /** Pushes to the engine, strictly in order. */
  chain: Promise<unknown>
  /** Give up: the session that arrives late must be cancelled, not used. */
  abandoned: boolean
  sampleRate: number
}

export interface DictationCallbacks {
  /** Provisional text from the engine (the `live` preference decides whether it goes to the input). */
  onPartial?: (text: string) => void
  /** End of the capture. Comes back empty when nobody spoke — whoever showed provisional
   *  text uses it to put the input back the way it was. */
  onFinal?: (text: string) => void
  /** Level (0..1) of each microphone block (~64 ms) — feeds the waveform. */
  onLevel?: (level: number) => void
}

export interface Dictation {
  settings: VoiceSttSettings
  /** Microphone open, capturing (and buffering while the engine is still loading). */
  listening: boolean
  /** The engine/model is still being prepared or the transcription is on its way. */
  starting: boolean
  error: string | null
  /** The audio of the failed capture is still in memory: `retry()` transcribes it. */
  canRetry: boolean
  dismissError: () => void
  start: () => Promise<void>
  stop: () => Promise<void>
  cancel: () => void
  /** Transcribes the audio kept from the capture that failed, without speaking again. */
  retry: () => Promise<void>
}

/**
 * Queues everything buffered, in order and in ~128 ms pieces, behind what was already
 * queued. Without a session nothing leaves: the audio waits in `pending`.
 */
function pushPending(capture: Capture): Promise<unknown> {
  const id = capture.sessionId
  if (!id || capture.frames === 0) return capture.chain
  const pieces = splitPcm(concatPcm(capture.pending), DICTATION_CHUNK_FRAMES)
  capture.pending = []
  capture.frames = 0
  for (const piece of pieces) {
    const pcm = pcm16ToBase64(piece)
    capture.chain = capture.chain.then(() => window.ipcRenderer.invoke(CHANNELS.push, { id, pcm }))
  }
  return capture.chain
}

/**
 * Releases the track and closes the AudioContext — ALWAYS, including when the engine
 * changes, the permission is denied or the component unmounts. A dangling microphone is
 * the lab's documented defect (the next capture came out mute). It keeps the audio buffers:
 * whoever discards the audio does it explicitly.
 */
function releaseCapture(capture: Capture) {
  capture.node.port.onmessage = null
  capture.source.disconnect()
  capture.node.disconnect()
  capture.sink.disconnect()
  for (const track of capture.stream.getTracks()) track.stop()
  // close() rejects if the context was already closed — not an error for us.
  void capture.ctx.close().catch(() => {})
}

/** "Cancelled while opening" marker — not an error to show. */
const CANCELLED = Symbol("dictation-cancelled")

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err))

export function useDictation(
  callbacks: DictationCallbacks = {},
  /** Forces preferences for this capture (the call always wants live text). */
  overrides: {
    live?: boolean
    /** Asked when a cue is about to play; `false` skips it (the call only wants the start
     *  cue once, not at every turn, and plays its own at hang-up). Default: always plays. */
    cue?: (kind: "start" | "stop") => boolean
  } = {},
): Dictation {
  const settings = useAppSettings((s) => s.settings)
  const forceLive = overrides.live
  const cueRef = useRef(overrides.cue)
  cueRef.current = overrides.cue
  const voice = useMemo(() => {
    const resolved = resolveVoiceSttSettings(settings)
    return forceLive === undefined ? resolved : { ...resolved, live: forceLive }
  }, [settings, forceLive])
  const [listening, setListening] = useState(false)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [canRetry, setCanRetry] = useState(false)

  const captureRef = useRef<Capture | null>(null)
  const sessionIdRef = useRef<string | null>(null)
  const startingRef = useRef(false)
  /** Sessions still preparing/transcribing; `starting` is "any". */
  const busyRef = useRef(0)
  /** Audio of the last failed capture (kept so the person can retry without speaking again). */
  const savedRef = useRef<{ pcm: Int16Array; sampleRate: number } | null>(null)
  // The button can be released before the microphone opens: end as soon as it opens.
  const stopRequestedRef = useRef(false)
  /**
   * Cancellation requested while the capture is STILL OPENING (engine starting, microphone
   * request in progress). Without this cancel() had nothing to cancel, the
   * opening finished on its own and left the microphone open with no owner — the
   * next start() saw the orphan capture, did not open another one and inherited its text.
   */
  const cancelRequestedRef = useRef(false)
  const callbacksRef = useRef(callbacks)
  useEffect(() => {
    callbacksRef.current = callbacks
  })

  const cue = useCallback((kind: "start" | "stop") => {
    if (!(cueRef.current?.(kind) ?? true)) return
    if (kind === "start") playListeningCue()
    else playStoppedCue()
  }, [])

  const busy = useCallback((delta: 1 | -1) => {
    busyRef.current = Math.max(0, busyRef.current + delta)
    setStarting(busyRef.current > 0)
  }, [])

  // Engine partials: only the capture in progress cares (the id must match).
  useEffect(() => {
    const ipc = window.ipcRenderer
    if (!ipc) return
    const wrapper = ipc.on(CHANNELS.partial, (payload) => {
      const data = payload as { id?: string; text?: string } | undefined
      if (!data || data.id !== sessionIdRef.current) return
      if (typeof data.text === "string" && data.text) callbacksRef.current.onPartial?.(data.text)
    })
    return () => ipc.off(CHANNELS.partial, wrapper)
  }, [])

  /** Keeps what was captured so "try again" can transcribe it (ignores stray clicks). */
  const saveForRetry = useCallback((capture: Capture) => {
    const pcm = concatPcm(capture.all)
    if (pcm.length < DICTATION_MIN_RETRY_FRAMES) {
      savedRef.current = null
      setCanRetry(false)
      return
    }
    savedRef.current = { pcm, sampleRate: capture.sampleRate }
    setCanRetry(true)
  }, [])

  /** The engine session did not come up (or the audio waited too long): the microphone
   *  stops, the audio stays in memory and the person is told — nothing is silently lost. */
  const failCapture = useCallback(
    (capture: Capture, err: unknown) => {
      capture.abandoned = true
      if (captureRef.current === capture) {
        captureRef.current = null
        sessionIdRef.current = null
        setListening(false)
        releaseCapture(capture)
        saveForRetry(capture)
        setError(errorMessage(err))
      }
    },
    [saveForRetry],
  )

  /** Ends the capture: releases the microphone, closes the audio and waits for the final
   *  text (or cancels the session, without text). */
  const finish = useCallback(
    async (capture: Capture, cancel = false) => {
      if (captureRef.current === capture) captureRef.current = null
      setListening(false)
      try {
        capture.node.port.postMessage("flush")
        await new Promise((resolve) => setTimeout(resolve, FLUSH_WAIT_MS))
      } catch {
        // worklet already gone: whatever was captured is already in the buffers
      }
      // Microphone closed BEFORE waiting for the engine: everything said is already in
      // memory, and the open track gets in the way of the next use (and startles the user).
      releaseCapture(capture)
      if (cancel) {
        capture.abandoned = true
        capture.all = []
        capture.pending = []
        capture.frames = 0
        sessionIdRef.current = null
        // A session that is still loading is cancelled when it arrives (see `begin`).
        if (capture.sessionId) {
          try {
            await window.ipcRenderer.invoke(CHANNELS.cancel, { id: capture.sessionId })
          } catch {
            // nothing left to cancel
          }
        }
        return
      }
      cue("stop")
      try {
        const id = await capture.session
        sessionIdRef.current = id
        await pushPending(capture)
        const result = (await window.ipcRenderer.invoke(CHANNELS.stop, { id })) as { text?: unknown } | undefined
        capture.all = []
        savedRef.current = null
        setCanRetry(false)
        callbacksRef.current.onFinal?.(typeof result?.text === "string" ? result.text : "")
      } catch (err) {
        // With no final text, the provisional text already in the input stays. The audio
        // stays in memory too: "try again" transcribes it without speaking again.
        saveForRetry(capture)
        setError(errorMessage(err))
      } finally {
        if (sessionIdRef.current === capture.sessionId) sessionIdRef.current = null
      }
    },
    [cue, saveForRetry],
  )

  const start = useCallback(async () => {
    if (captureRef.current || startingRef.current) return
    if (!voice.enabled || !dictationSupported()) return
    const ipc = window.ipcRenderer
    stopRequestedRef.current = false
    cancelRequestedRef.current = false
    startingRef.current = true
    savedRef.current = null
    setCanRetry(false)
    setError(null)
    busy(1)
    let busyDone = false
    const doneBusy = () => {
      if (busyDone) return
      busyDone = true
      busy(-1)
    }
    // Every async step of the opening checks whether it should still open.
    const bail = () => {
      if (cancelRequestedRef.current) throw CANCELLED
    }

    let ctx: AudioContext | null = null
    let stream: MediaStream | null = null
    let session: Promise<string> | null = null
    try {
      // 1) The AudioContext is created INSIDE the gesture (the button's pointerdown) and is
      //    resumed right away: outside the gesture it may start suspended and then the
      //    worklet never runs — the "recording" would be mute (vozlab §14).
      ctx = new AudioContext({ sampleRate: DICTATION_SAMPLE_RATE })
      if (ctx.state === "suspended") await ctx.resume()
      bail()
      if (ctx.state !== "running") throw new Error("audio-context-not-running")
      const sampleRate = ctx.sampleRate

      // 2) The engine session starts NOW, in parallel with the microphone: the model load no
      //    longer holds the audio back. The audio waits in memory until the id arrives.
      session = (async () => {
        const started = (await ipc.invoke(CHANNELS.start, {
          engine: voice.engine,
          modelId: voice.modelId ?? undefined,
          language: voice.language,
          sampleRate,
          threads: voice.threads,
          live: voice.live,
        })) as { id?: unknown } | undefined
        if (!started || typeof started.id !== "string") throw new Error("voice:stt:start without id")
        return started.id
      })()
      // The handlers below consume the result; this keeps a rejection from ever being "unhandled".
      session.catch(() => {})

      // 3) Microphone and worklet
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          // `ideal`, not `exact`: the chosen microphone unplugged falls back to the system
          // default instead of taking the dictation down with OverconstrainedError.
          ...(voice.micDeviceId ? { deviceId: { ideal: voice.micDeviceId } } : {}),
        },
      })
      bail()
      await ctx.audioWorklet.addModule(pcmWorkletUrl(document.baseURI))
      bail()
      const node = new AudioWorkletNode(ctx, PCM_WORKLET_PROCESSOR)
      const source = ctx.createMediaStreamSource(stream)
      const sink = ctx.createGain()
      // Gain 0 at the destination keeps the graph being pulled (without it the worklet
      // is not called) without sending the microphone back to the speakers.
      sink.gain.value = 0
      source.connect(node)
      node.connect(sink)
      sink.connect(ctx.destination)

      const capture: Capture = {
        sessionId: null,
        session,
        ctx,
        stream,
        source,
        node,
        sink,
        pending: [],
        frames: 0,
        all: [],
        chain: Promise.resolve(),
        abandoned: false,
        sampleRate,
      }
      node.port.onmessage = (event) => {
        const pcm = (event.data as { pcm?: Int16Array } | undefined)?.pcm
        if (!pcm || pcm.length === 0) return
        callbacksRef.current.onLevel?.(pcmLevel(pcm))
        capture.pending.push(pcm)
        capture.all.push(pcm)
        capture.frames += pcm.length
        if (!capture.sessionId) {
          // Still waiting for the model: past a minute it is a failed start, said out loud —
          // the audio stays in memory for "try again".
          if (capture.frames > DICTATION_MAX_PREPARE_FRAMES && captureRef.current === capture) {
            failCapture(capture, new Error("voice engine took too long to start"))
          }
          return
        }
        if (capture.frames >= DICTATION_CHUNK_FRAMES) void pushPending(capture).catch(() => {})
      }

      // Session ready: the backlog goes out first, in order, then the live audio follows.
      session.then(
        (id) => {
          doneBusy()
          if (capture.abandoned) {
            // Cancelled or failed while loading: this session has no owner anymore.
            void Promise.resolve(ipc.invoke(CHANNELS.cancel, { id })).catch(() => {})
            return
          }
          capture.sessionId = id
          if (captureRef.current === capture) sessionIdRef.current = id
          void pushPending(capture).catch(() => {})
        },
        (err) => {
          doneBusy()
          failCapture(capture, err)
        },
      )

      captureRef.current = capture
      startingRef.current = false
      setListening(true)
      // The audio is being kept from now on: this is the "you can talk" signal. Not when the
      // button was already released (a tap that ended before the opening).
      if (!stopRequestedRef.current) cue("start")

      if (stopRequestedRef.current) {
        stopRequestedRef.current = false
        await finish(capture)
      }
    } catch (err) {
      // Failed before the capture existed (permission denied, no microphone, cancelled):
      // no session dangling in main, no microphone left open.
      if (session) {
        void session.then((id) => Promise.resolve(ipc.invoke(CHANNELS.cancel, { id })).catch(() => {})).catch(() => {})
      }
      sessionIdRef.current = null
      if (stream) for (const track of stream.getTracks()) track.stop()
      if (ctx) void ctx.close().catch(() => {})
      doneBusy()
      // Cancelled in the middle of the opening is not an error: it just does not open.
      if (err !== CANCELLED) setError(errorMessage(err))
    } finally {
      startingRef.current = false
    }
  }, [busy, cue, failCapture, finish, voice])

  const stop = useCallback(async () => {
    const capture = captureRef.current
    if (!capture) {
      // Released before the capture existed: whoever finishes the start ends it.
      stopRequestedRef.current = true
      return
    }
    await finish(capture)
  }, [finish])

  const cancel = useCallback(() => {
    stopRequestedRef.current = false
    const capture = captureRef.current
    if (!capture) {
      // Still opening: whoever is opening gives up at the next step.
      if (startingRef.current) cancelRequestedRef.current = true
      return
    }
    void finish(capture, true)
  }, [finish])

  const retry = useCallback(async () => {
    const saved = savedRef.current
    if (!saved || startingRef.current || captureRef.current || busyRef.current > 0) return
    const ipc = window.ipcRenderer
    setError(null)
    setCanRetry(false)
    busy(1)
    let id: string | null = null
    try {
      const started = (await ipc.invoke(CHANNELS.start, {
        engine: voice.engine,
        modelId: voice.modelId ?? undefined,
        language: voice.language,
        sampleRate: saved.sampleRate,
        threads: voice.threads,
        live: voice.live,
      })) as { id?: unknown } | undefined
      if (!started || typeof started.id !== "string") throw new Error("voice:stt:start without id")
      id = started.id
      sessionIdRef.current = id
      for (const piece of splitPcm(saved.pcm, DICTATION_CHUNK_FRAMES)) {
        await ipc.invoke(CHANNELS.push, { id, pcm: pcm16ToBase64(piece) })
      }
      const result = (await ipc.invoke(CHANNELS.stop, { id })) as { text?: unknown } | undefined
      savedRef.current = null
      callbacksRef.current.onFinal?.(typeof result?.text === "string" ? result.text : "")
    } catch (err) {
      if (id) void Promise.resolve(ipc.invoke(CHANNELS.cancel, { id })).catch(() => {})
      // Still kept: the person can try again, or give up.
      setCanRetry(true)
      setError(errorMessage(err))
    } finally {
      sessionIdRef.current = null
      busy(-1)
    }
  }, [busy, voice])

  // Unmounted in the middle of the speech (chat switch, panel closed): release the
  // microphone and cancel the session, without waiting for text.
  useEffect(
    () => () => {
      // Unmounted with the capture still opening: it cannot finish opening.
      cancelRequestedRef.current = true
      const capture = captureRef.current
      captureRef.current = null
      sessionIdRef.current = null
      if (!capture) return
      capture.abandoned = true
      releaseCapture(capture)
      capture.all = []
      capture.pending = []
      // A session still loading is cancelled when it arrives (`abandoned`).
      if (capture.sessionId) {
        void Promise.resolve(window.ipcRenderer.invoke(CHANNELS.cancel, { id: capture.sessionId })).catch(() => {})
      }
    },
    [],
  )

  // The persona stays in "listening" while recording — from the instant of the press, which
  // is when the user already understands they are speaking. The state is global because the
  // persona lives in another branch of the tree (stores/voice-activity).
  useEffect(() => {
    useVoiceActivity.getState().setListening(listening)
  }, [listening])
  useEffect(() => () => useVoiceActivity.getState().setListening(false), [])

  /** Hides the error notice (the button goes back to normal without a new attempt). The
   *  audio kept for "try again" stays until the next capture. */
  const dismissError = useCallback(() => setError(null), [])

  return { settings: voice, listening, starting, error, canRetry, start, stop, cancel, dismissError, retry }
}
