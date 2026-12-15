import type { Intent } from '../domain/intents'

export interface RouterContext {
  /** Frontmost application name, when known. A hint, never an authority. */
  readonly activeApp?: string
  /** True when some text is currently selected. */
  readonly hasSelection?: boolean
  /** UI language, as a hint only. */
  readonly locale?: 'pt' | 'en'
}

export interface RouteRequest {
  readonly utterance: string
  readonly context?: RouterContext
}

export interface RouteResult {
  readonly intent: Intent
  /**
   * Calibrated probability of `intent`, 0..1. An adapter that cannot calibrate must say so by
   * abstaining rather than inventing a number: the caller thresholds this value.
   */
  readonly confidence: number
  /** True when the adapter declines to decide; the caller then uses the chat. */
  readonly abstain: boolean
}

/**
 * Small local decision layer: utterance -> intent. It only picks a label. Arguments and risk are
 * judged afterwards by deterministic code, so no adapter is ever the only safety gate.
 */
export interface IntentRouter {
  readonly name: string
  route(request: RouteRequest): Promise<RouteResult>
  /** Releases whatever the adapter holds (models, native sessions). Safe to call twice. */
  dispose(): Promise<void>
}
