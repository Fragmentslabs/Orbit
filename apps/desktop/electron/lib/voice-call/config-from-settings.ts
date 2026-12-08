import type { CallConfigOverrides } from '@orbit/voice-call'
import type { VoiceSettings } from '@shared/voice'

/** The realtime engine never closes a turn on less silence than this (a breath is ~300 ms). */
export const MIN_REALTIME_SILENCE_MS = 500

/** How long and how many words a sound needs to cut the agent off (the default is `normal`). */
const INTERRUPTION_BY_SENSITIVITY = {
  high: { minSpeechMs: 250, minWords: 1 },
  normal: { minSpeechMs: 350, minWords: 2 },
  low: { minSpeechMs: 600, minWords: 3 },
} as const

/** Language the dictation settings pin down, or undefined when it is detected per turn. */
export function languageFromSettings(stt: Pick<VoiceSettings['stt'], 'language'>): string | undefined {
  const language = stt.language
  return !language || language === 'auto' || language === 'na' ? undefined : language
}

/**
 * Maps the app's voice settings onto the call's tunables. `silenceMs` becomes the silence that
 * closes a segment (with the 500 ms floor); `bargeIn` switches interruption by talking.
 */
export function callConfigFromSettings(voice: VoiceSettings, language?: string): CallConfigOverrides {
  const minSilenceMs = Math.max(MIN_REALTIME_SILENCE_MS, voice.call.silenceMs)
  return {
    language: language ?? languageFromSettings(voice.stt),
    endpointing: {
      minSilenceMs,
      // The hard limit must stay above the soft one or a turn could never wait for a thought.
      maxSilenceMs: Math.max(2500, minSilenceMs + 1000),
    },
    interruption: { enabled: voice.call.bargeIn, ...INTERRUPTION_BY_SENSITIVITY[voice.call.interruptSensitivity ?? 'normal'] },
  }
}
