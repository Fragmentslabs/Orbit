import type { CallPorts } from '@orbit/voice-call'
import { OrbitChatAgentAdapter, createDesktopChatGateway, resolveDesktopSessionContext } from './agent'
import type { AgentSessionContext, ChatGateway } from './agent'
import { OrbitSttAdapter, createDesktopSttGateway, desktopSttPreferences } from './stt'
import type { SttGateway, SttPreferences } from './stt'
import { OrbitTtsAdapter, desktopSynthesisSource } from './tts'
import type { SynthesisSource } from './tts'
import { EnergyVad } from './vad'
import type { EnergyVadOptions } from './vad'
import type { VoiceActivityDetector } from '@orbit/voice-call'
import type { CallTurnConfig } from '../protocol'
import { desktopRouterIntercept } from './agent/router-intercept'
import { currentMainLocale, tNow } from '../../i18n'
import { evaluateExpression } from '../../overlay/quick/math'

export interface DesktopCallPortsOptions {
  /** The conversation the call talks in. */
  readonly sessionId: string
  /** Model the renderer shows for the chat; used before the cached/selected one. */
  readonly model?: { readonly providerId: string; readonly modelId: string }
  /** Extra options/vision model every turn of the call carries (the overlay's modes). */
  readonly turn?: CallTurnConfig | (() => CallTurnConfig | undefined)
  /** Localised mark for an interrupted answer in the history (default "…"). */
  readonly interruptionMarker?: string
  /**
   * The voice detector. Defaults to a fresh `EnergyVad`; pass `await createDesktopSileroVad()` for
   * the model-based one.
   */
  /** The call's `toSpeech`, so an interrupted answer is cut where the voice stopped. */
  readonly toSpeech?: (text: string) => string
  readonly vad?: VoiceActivityDetector
  readonly vadOptions?: EnergyVadOptions
  /** Overrides for tests or for swapping an engine; each defaults to the real Orbit wiring. */
  readonly sttGateway?: SttGateway
  readonly sttPreferences?: () => SttPreferences
  readonly synthesisSource?: SynthesisSource
  readonly chatGateway?: ChatGateway
  readonly resolveContext?: (sessionId: string) => Promise<AgentSessionContext>
  /** Replaces the overlay router hook (tests). Only consulted when the turn config turns the router on. */
  readonly intercept?: (text: string) => Promise<string | null>
}

/**
 * Every port of a call except the audio sink (the caller owns where the sound plays), wired to
 * Orbit's dictation engines, speech synthesis and chat engine.
 */
export function createDesktopCallPorts(options: DesktopCallPortsOptions): Omit<CallPorts, 'sink'> {
  return {
    stt: new OrbitSttAdapter({
      gateway: options.sttGateway ?? createDesktopSttGateway(),
      preferences: options.sttPreferences ?? desktopSttPreferences,
    }),
    tts: new OrbitTtsAdapter({ source: options.synthesisSource ?? desktopSynthesisSource }),
    agent: new OrbitChatAgentAdapter({
      gateway: options.chatGateway ?? createDesktopChatGateway(),
      sessionId: options.sessionId,
      resolveContext: options.resolveContext ?? ((id) => resolveDesktopSessionContext(id, options.model, typeof options.turn === 'function' ? options.turn() : options.turn)),
      interruptionMarker: options.interruptionMarker,
      normalize: options.toSpeech,
      intercept: async (text) => {
        const turn = typeof options.turn === 'function' ? options.turn() : options.turn
        // Pure arithmetic costs nothing and has no side effect: it goes before the router and never
        // reaches the model (same rule as the typed field in the panel).
        if (turn?.quickMath) {
          const local = evaluateExpression(text, { locale: currentMainLocale() ?? 'en' })
          if (local) return tNow('overlayRouter.math', { result: local.formatted })
        }
        if (!turn?.router) return null
        return (options.intercept ?? desktopRouterIntercept)(text)
      },
    }),
    vad: options.vad ?? new EnergyVad(options.vadOptions),
  }
}
