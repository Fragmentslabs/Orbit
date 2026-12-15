import type { CallEvent } from '../domain/events'
import type { PcmChunk } from '../domain/audio'
import type { CallPhase } from '../domain/phase'
import type { AgentPort } from '../ports/agent'
import type { AudioSink } from '../ports/audio-io'
import type { Clock } from '../ports/clock'
import type { SpeechToText, Unsubscribe } from '../ports/stt'
import type { TextToSpeech } from '../ports/tts'
import type { TurnDetector } from '../ports/turn-detector'
import type { VoiceActivityDetector } from '../ports/vad'
import type { CallConfig } from './config'

/** Everything a call needs from the outside. Adapters implement these; the call never imports them. */
export interface CallPorts {
  readonly stt: SpeechToText
  readonly tts: TextToSpeech
  readonly agent: AgentPort
  readonly vad: VoiceActivityDetector
  readonly sink: AudioSink
  /** Optional smarter end-of-turn decision; without it the call uses silence and punctuation. */
  readonly turnDetector?: TurnDetector
  /** Defaults to the system clock. */
  readonly clock?: Clock
  /**
   * Turns agent text into what is read aloud (numbers spelled out, markup removed).
   * Defaults to the normaliser of `speech-text`.
   */
  readonly toSpeech?: (text: string, language?: string) => string
  /** Ids for turns (defaults to a counter: turn-1, turn-2...). Inject one for deterministic ids. */
  readonly idGenerator?: () => string
}

/** Public surface of a running call. Transport and UI code only ever see this. */
export interface CallSession {
  readonly phase: CallPhase
  /** Opens the line. Resolves once the call is listening. */
  start(): Promise<void>
  /** Feeds microphone audio, in order, at any chunk size. */
  pushAudio(chunk: PcmChunk): void
  /** The person pressed "interrupt": cuts the agent's voice and hands them the turn. */
  interrupt(): void
  /**
   * Has the agent speak about something the person did not just ask (a task they started has
   * finished). `note` is for the agent, not words of the person. It runs as soon as the line is quiet:
   * never over the person's speech or the agent's own answer. Returns false when the call is over.
   */
  announce(note: string): boolean
  /**
   * Reads aloud text already written on screen (the rest of an answer the voice cut), with no
   * agent turn and no chat message. Only when the line is quiet: false when busy, over or empty.
   */
  speak(text: string): boolean
  /** Ends the call and releases everything. Safe to call twice. */
  hangUp(): Promise<void>
  subscribe(listener: (event: CallEvent) => void): Unsubscribe
}

export type CreateCallSession = (ports: CallPorts, config?: Partial<CallConfig>) => CallSession
