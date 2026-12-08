/**
 * Voice requests of the companion (transcribe, speak, status) and the start context.
 *
 * Dictation: the phone records, converts to mono PCM16 and sends the base64 through the REST
 * route POST /api/voice/transcribe; the transcription runs on the desktop, with a local engine
 * (see docs/voice.md). No audio leaves for the cloud.
 */

import type { VoiceEngineId, VoiceEngineStatus } from '../voice'

/** Body of POST /api/voice/transcribe. */
export interface VoiceTranscribeRequest {
  /** PCM16 audio with sign, little-endian, in base64. */
  pcm: string
  /** Sample rate of the PCM, in Hz (the app records at 16 kHz). */
  sampleRate: number
  /** Transcription engine; absent = the desktop default. */
  engine?: VoiceEngineId
  modelId?: string | null
  /** Expected language (e.g. 'pt'); absent = automatic detection. */
  language?: string
}

/** Response of POST /api/voice/transcribe. */
export interface VoiceTranscribeResponse {
  /** Recognized text (empty string when nobody spoke). */
  text: string
  /** Duration of the received audio, in milliseconds. */
  audioMs: number
  /** Time spent in the transcription, in milliseconds. */
  ms: number
}

/**
 * Body of POST /api/voice/speak — reading aloud from the phone.
 *
 * The device does not run a voice engine: it sends the TEXT and receives the URL of a WAV
 * synthesized on the desktop, served by the `audio` scope with a token in the path (the
 * same route the player already uses for the agent's audio).
 */
export interface VoiceSpeakRequest {
  /** Text to speak. Empty is 400. */
  text: string
  /** Voice M1–M5 / F1–F5; absent = the voice from the desktop preferences. */
  voice?: string
  /** Language (`pt`, `en`, …) or `auto`; absent = the one from the preferences. */
  lang?: string
  /** Speed factor 0.5–2; absent = the one from the preferences. */
  speed?: number
}

/** Response of POST /api/voice/speak. */
export interface VoiceSpeakResponse {
  /** Id of the WAV in the audio collection (`aud_….wav`). */
  id: string
  /** Absolute and signed URL — the player opens it directly, with Range. */
  url: string
  /** Duration of the audio, in milliseconds. */
  durationMs: number
  /**
   * It was already synthesized (same text, same voice): the response came from the desktop
   * cache and there was no new synthesis. Useful for diagnosis, not for the UI.
   */
  cached: boolean
}

/**
 * Why POST /api/voice/speak refused.
 *
 * The desktop sends the CODE, not the sentence: the message the person reads is written
 * by whoever knows which language they are reading in — the app. A ready sentence here
 * would arrive in Portuguese on the screen of someone using the phone in English.
 */
export type VoiceSpeakErrorCode =
  | 'tts_disabled'
  | 'voice_unavailable'
  | 'invalid_text'
  | 'text_too_long'
  | 'invalid_voice'
  | 'invalid_lang'
  | 'invalid_speed'

/** Error body of POST /api/voice/speak. */
export interface VoiceSpeakErrorResponse {
  /** Stable code, translated by the app. It is never a sentence. */
  error: VoiceSpeakErrorCode
  /**
   * Technical detail of the engine (from the bottom of the stack), for the log. It may come in the
   * desktop's language and must NOT go to the screen.
   */
  detail?: string
}

/**
 * Response of GET /api/voice/status.
 *
 * `engines` is the same portrait the voice screen of the desktop uses
 * (`VoiceEngineStatus`, from @shared/voice): the app shows the reason when
 * dictation is not ready (engine without a binary, model not downloaded).
 */
export interface VoiceStatusResponse {
  /** There is at least one engine able to transcribe now. */
  ready: boolean
  engines: VoiceEngineStatus[]
  /**
   * Call mode on the desktop: the phone offers the call button only when `call.enabled` and
   * dictation (`stt`) are on there, and uses `silenceMs` as the pause that ends a turn.
   * Absent on a desktop older than this field — the app then treats the call as available.
   */
  call?: { enabled: boolean; silenceMs: number }
  stt?: { enabled: boolean }
  tts?: { enabled: boolean }
  /**
   * The desktop can run the streaming call (`call:*` messages, see `CallStartRequest`). Absent
   * (an older desktop) means false: the phone then uses the old record-and-upload call.
   */
  realtimeCall?: boolean
}

/**
 * What the start screen needs from the desktop that the phone cannot know: the name it learned (for
 * the greeting) and which resources are on (a capability whose tool is off is not suggested).
 */
export interface StartContextResponse {
  userName: string | null
  features: { tts: boolean; stt: boolean; browser: boolean }
}
