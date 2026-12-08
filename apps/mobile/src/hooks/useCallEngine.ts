/**
 * Picks the engine of the voice call: the streaming one (audio both ways over the socket) when
 * the phone's switch is on AND the desktop says it supports it AND this build can do it; the
 * original record-and-upload call otherwise, so an old desktop keeps working. The choice is made
 * when the call starts and kept until it ends. Both hooks stay mounted (hooks cannot be
 * conditional) and idle.
 */
import { useCallback, useEffect, useState } from 'react'
import { realtimeCallSupported } from '~/lib/call-socket'
import { useRealtimeCallPrefs } from '~/stores/realtime-call-prefs-store'
import { useVoiceDesktopStore } from '~/stores/voice-desktop-store'
import { useRealtimeCall } from './useRealtimeCall'
import { useVoiceCall, type VoiceCall } from './useVoiceCall'

export function useCallEngine(options: {
  sessionId?: string | null
  submit: (text: string) => boolean
  silenceMs?: number
  language?: string
}): VoiceCall {
  const legacy = useVoiceCall(options)
  const realtime = useRealtimeCall({ sessionId: options.sessionId, language: options.language })
  const [engine, setEngine] = useState<'legacy' | 'realtime'>('legacy')
  const enabled = useRealtimeCallPrefs((s) => s.enabled)
  const desktopRealtime = useVoiceDesktopStore((s) => s.realtimeCall)

  useEffect(() => {
    void useRealtimeCallPrefs.getState().loadPrefs()
  }, [])

  const { start: startLegacy } = legacy
  const { start: startRealtime } = realtime
  const start = useCallback(() => {
    if (enabled && desktopRealtime && options.sessionId && realtimeCallSupported()) {
      setEngine('realtime')
      startRealtime()
    } else {
      setEngine('legacy')
      startLegacy()
    }
  }, [enabled, desktopRealtime, options.sessionId, startLegacy, startRealtime])

  if (engine === 'realtime') {
    return { ...realtime, heard: '', start }
  }
  return { ...legacy, start }
}
