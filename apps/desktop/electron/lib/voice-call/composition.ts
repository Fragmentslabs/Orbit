import {
  createCallSession,
  prepareForSpeech,
  resolveCallConfig,
  type CallPorts,
  type CallSession,
  type AudioSink,
  type TurnDetector,
  type VoiceActivityDetector,
} from '@orbit/voice-call'
import type { VoiceSettings } from '@shared/voice'
import type { DesktopCallPortsOptions } from './adapters/compose'
import type { CallTurnConfig } from './protocol'
import { EnergyVad } from './adapters/vad/energy-vad'
import { callConfigFromSettings } from './config-from-settings'

/** What the composition needs from the outside; every field has a real default in `desktopCompositionDeps`. */
export interface CompositionDeps {
  createPorts(options: DesktopCallPortsOptions): Omit<CallPorts, 'sink'>
  /** The model-based voice detector; may reject, the energy one is used then. */
  createSileroVad(): Promise<VoiceActivityDetector>
  smartTurn: {
    isInstalled(): boolean
    create(): TurnDetector
    /** Starts the pinned download; the call never waits for it. */
    download(): Promise<unknown>
  }
  log(message: string): void
}

export interface ComposeInput {
  readonly sessionId: string
  readonly language?: string
  /** Model of the chat as the renderer sees it; wins over the main-process cache. */
  readonly model?: { readonly providerId: string; readonly modelId: string }
  /** Extra options/vision model for every turn (the overlay's modes). */
  readonly turn?: CallTurnConfig | (() => CallTurnConfig | undefined)
  readonly voice: VoiceSettings
  readonly sink: AudioSink
  readonly deps: CompositionDeps
}

/** Builds a call session out of the desktop adapters, the settings and the renderer sink. */
export async function composeCall(input: ComposeInput): Promise<CallSession> {
  const { deps, voice } = input
  const vad = await deps.createSileroVad().catch((err: unknown) => {
    deps.log(`[voice-call] Silero VAD unavailable, using the energy detector: ${String(err)}`)
    return new EnergyVad()
  })
  const toSpeech = (text: string, language?: string): string => prepareForSpeech(text, { language })
  const ports = deps.createPorts({ sessionId: input.sessionId, toSpeech, vad, model: input.model, turn: input.turn })
  const turnDetector = voice.call.smartTurn ? resolveTurnDetector(deps) : undefined
  return createCallSession(
    { ...ports, sink: input.sink, toSpeech, ...(turnDetector ? { turnDetector } : {}) },
    resolveCallConfig(callConfigFromSettings(voice, input.language)),
  )
}

function resolveTurnDetector(deps: CompositionDeps): TurnDetector | undefined {
  if (deps.smartTurn.isInstalled()) return deps.smartTurn.create()
  deps.log('[voice-call] Smart Turn model missing: downloading it in the background, continuing without it')
  deps.smartTurn.download().catch((err: unknown) => deps.log(`[voice-call] Smart Turn download failed: ${String(err)}`))
  return undefined
}
