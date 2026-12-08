/**
 * The streaming call on the phone: the desktop runs the whole call engine (voice detection,
 * turn taking, speech recognition, the agent, streaming speech) and this hook is its microphone
 * and loudspeaker over the already authenticated companion socket.
 *
 *   up    mic → 30 ms PCM16 frames → `call:audio` (bounded queue, oldest dropped when congested)
 *   down  `call:audio-out` → PlaybackCore → WAV segments in an expo-audio playlist → `call:playback`
 *   UI    `call:event` mirrors the engine (phase, partial text, captions)
 *
 * Half-duplex (no echo cancellation on the phone): while the agent's audio is queued or playing
 * the microphone sends nothing, so it never hears itself; "interrupt" is the barge-in. Same
 * public shape as `useVoiceCall`, so the call UI can switch with minimal change.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
import { setAudioModeAsync } from 'expo-audio'
import {
  decodePcm16,
  encodePcm16,
  type CallAudioOutEvent,
  type CallEndedEvent,
  type CallFlushEvent,
  type CallPongEvent,
  type CallStartResult,
  type CallUiEvent,
} from '@orbit/shared'
import i18n from '~/i18n'
import { createCallPlayer, type CallPlayer } from '~/lib/call-playback'
import { PlaybackCore } from '~/lib/call-playback-core'
import { callSocketOf, type CallSocket } from '~/lib/call-socket'
import { UPLINK_MAX_BUFFERED_BYTES, UplinkQueue, micOpen } from '~/lib/call-uplink'
import { initialRealtimeState, reduceRealtimeCall, rttFromPong, type RealtimeCallState } from '~/lib/realtime-call-state'
import { pcmDbLevel, pcmLevel, pushLevel } from '~/lib/dictation-logic'
import { pcm16ToWavBase64 } from '~/lib/call-wav'
import { useCallCapture } from '~/lib/call-capture'
import { useConnectionStore } from '~/stores/connection-store'
import type { DictationLevels } from './useDictation'
import type { CallCaption, CallPhase } from './useVoiceCall'

const PING_EVERY_MS = 2_000
const MAX_LEVELS = 96

export interface RealtimeCall {
  active: boolean
  phase: CallPhase
  error: string | null
  caption: CallCaption | null
  levels: MutableRefObject<DictationLevels>
  /** Round trip to the desktop in ms (null until the first answer). */
  rttMs: number | null
  start: () => void
  hangUp: () => void
  interrupt: () => void
  dismissError: () => void
}

export function useRealtimeCall({ sessionId, language }: { sessionId?: string | null; language?: string }): RealtimeCall {
  const [active, setActive] = useState(false)
  const [state, setState] = useState<RealtimeCallState>(initialRealtimeState)
  const [error, setError] = useState<string | null>(null)
  const [rttMs, setRttMs] = useState<number | null>(null)

  const socketRef = useRef<CallSocket | null>(null)
  const callIdRef = useRef<string | null>(null)
  const coreRef = useRef<PlaybackCore | null>(null)
  const playerRef = useRef<CallPlayer | null>(null)
  const queueRef = useRef(new UplinkQueue())
  const fullDuplexRef = useRef(false)
  const wasActiveRef = useRef(false)
  const endedAtRef = useRef<number | null>(null)
  const cleanupRef = useRef<Array<() => void>>([])
  const activeRef = useRef(false)
  const levels = useRef<DictationLevels>({ values: [], at: 0 })
  const pingSentRef = useRef(new Map<number, number>())

  const pump = useCallback(() => {
    const socket = socketRef.current
    const callId = callIdRef.current
    if (!socket || !callId) return
    const room = () => socket.bufferedAmount() < UPLINK_MAX_BUFFERED_BYTES
    for (const frame of queueRef.current.drain(room)) {
      if (!socket.notify({ type: 'call:audio', callId, seq: frame.seq, pcm: encodePcm16(frame.samples) })) break
    }
  }, [])

  const onFrame = useCallback(
    (samples: Int16Array, raw: Uint8Array) => {
      if (!activeRef.current || !callIdRef.current) return
      pushLevel(levels.current.values, pcmLevel(raw), MAX_LEVELS)
      levels.current.db = pcmDbLevel(raw)
      levels.current.at = Date.now()
      const now = Date.now()
      const playing = coreRef.current?.active ?? false
      if (wasActiveRef.current && !playing) endedAtRef.current = now
      wasActiveRef.current = playing
      if (!micOpen({ fullDuplex: fullDuplexRef.current, playbackActive: playing, playbackEndedAt: endedAtRef.current, now })) return
      queueRef.current.enqueue(samples)
      pump()
    },
    [pump],
  )
  const capture = useCallCapture(onFrame)
  const captureRef = useRef(capture)
  useEffect(() => {
    captureRef.current = capture
  })

  const teardown = useCallback(() => {
    activeRef.current = false
    for (const fn of cleanupRef.current) fn()
    cleanupRef.current = []
    captureRef.current.stop()
    coreRef.current?.dispose()
    coreRef.current = null
    playerRef.current?.release()
    playerRef.current = null
    queueRef.current.clear()
    pingSentRef.current.clear()
    callIdRef.current = null
    socketRef.current = null
    wasActiveRef.current = false
    endedAtRef.current = null
    setActive(false)
    setState(initialRealtimeState)
    void setAudioModeAsync({ allowsRecording: false }).catch(() => undefined)
  }, [])

  const fail = useCallback(
    (message: string) => {
      setError(message)
      teardown()
    },
    [teardown],
  )

  const hangUp = useCallback(() => {
    if (!activeRef.current) return
    const callId = callIdRef.current
    if (callId) socketRef.current?.notify({ type: 'call:hangup', callId })
    teardown()
  }, [teardown])

  const interrupt = useCallback(() => {
    const callId = callIdRef.current
    const core = coreRef.current
    if (!activeRef.current || !callId || !core) return
    socketRef.current?.notify({ type: 'call:interrupt', callId })
    // Silence at once; the desktop's own flush (same epoch) arrives right behind.
    core.flush(core.currentEpoch + 1)
    endedAtRef.current = Date.now()
  }, [])

  const start = useCallback(() => {
    if (activeRef.current) return
    const socket = callSocketOf(useConnectionStore.getState().wsClient)
    if (!socket || !sessionId) {
      setError(i18n.t('promptInput.voice.realtimeUnavailable'))
      return
    }
    activeRef.current = true
    setActive(true)
    setError(null)
    setState(initialRealtimeState)
    socketRef.current = socket
    queueRef.current = new UplinkQueue()
    levels.current = { values: [], at: 0 }

    const core = new PlaybackCore({
      player: {
        addSegment: (wav, index) => playerRef.current?.addSegment(wav, index),
        playFrom: (index) => playerRef.current?.playFrom(index),
        clear: () => playerRef.current?.clear(),
      },
      toWav: pcm16ToWavBase64,
      onReport: (report) => {
        const callId = callIdRef.current
        if (callId) socket.notify({ type: 'call:playback', callId, ...report })
      },
      now: Date.now,
      schedule: (fn, ms) => {
        const timer = setTimeout(fn, ms)
        return () => clearTimeout(timer)
      },
    })
    coreRef.current = core
    playerRef.current = createCallPlayer((status) => core.onStatus(status))

    const mine = (callId: string) => callIdRef.current === null || callIdRef.current === callId
    cleanupRef.current = [
      socket.subscribe('call:audio-out', (event) => {
        const e = event as CallAudioOutEvent
        if (!mine(e.callId)) return
        const decoded = decodePcm16(e.pcm, e.sampleRate)
        if (decoded) core.receive({ epoch: e.epoch, seq: e.seq, sampleRate: decoded.sampleRate, samples: decoded.samples })
      }),
      socket.subscribe('call:flush', (event) => {
        const e = event as CallFlushEvent
        if (mine(e.callId)) core.flush(e.epoch)
      }),
      socket.subscribe('call:event', (event) => {
        const e = event as CallUiEvent
        if (mine(e.callId)) setState((s) => reduceRealtimeCall(s, e.event))
      }),
      socket.subscribe('call:ended', (event) => {
        const e = event as CallEndedEvent
        if (mine(e.callId)) fail(i18n.t('promptInput.voice.realtimeEnded'))
      }),
      socket.subscribe('call:pong', (event) => {
        const e = event as CallPongEvent
        const sentAt = pingSentRef.current.get(e.t)
        if (sentAt !== undefined) {
          pingSentRef.current.delete(e.t)
          setRttMs(rttFromPong(sentAt, Date.now()))
        }
      }),
      // A dropped socket ends the call on this side (the desktop hangs its own up on close).
      socket.onDisconnect(() => fail(i18n.t('promptInput.voice.realtimeDropped'))),
    ]

    void (async () => {
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true }).catch(() => undefined)
      let result: CallStartResult | undefined
      try {
        const res = await socket.request({ type: 'call:start', sessionId, language })
        if (!activeRef.current) {
          // Hung up while the desktop was still starting: close the call it just opened.
          const late = res.data as CallStartResult | undefined
          if (res.ok && late) socket.notify({ type: 'call:hangup', callId: late.callId })
          return
        }
        if (!res.ok) return fail(i18n.t(res.error === 'call_unavailable' ? 'promptInput.voice.realtimeUnavailable' : 'promptInput.voice.failed'))
        result = res.data as CallStartResult
      } catch {
        return fail(i18n.t('promptInput.voice.offline'))
      }
      callIdRef.current = result.callId
      fullDuplexRef.current = result.fullDuplex
      if (!(await captureRef.current.start())) {
        socket.notify({ type: 'call:hangup', callId: result.callId })
        return fail(i18n.t('promptInput.voice.permission'))
      }
      const ping = setInterval(() => {
        const callId = callIdRef.current
        if (!callId) return
        const t = Date.now()
        pingSentRef.current.set(t, t)
        socket.notify({ type: 'call:ping', callId, t })
      }, PING_EVERY_MS)
      cleanupRef.current.push(() => clearInterval(ping))
    })()
  }, [sessionId, language, fail])

  // Leaving the screen in the middle of the call hangs it up.
  const hangUpRef = useRef(hangUp)
  useEffect(() => {
    hangUpRef.current = hangUp
  })
  useEffect(() => () => hangUpRef.current(), [])

  // The desktop reported a fatal engine error.
  useEffect(() => {
    if (active && state.fatalError) fail(state.fatalError)
  }, [active, state.fatalError, fail])

  const dismissError = useCallback(() => setError(null), [])

  return { active, phase: state.phase, error, caption: state.caption, levels, rttMs, start, hangUp, interrupt, dismissError }
}
