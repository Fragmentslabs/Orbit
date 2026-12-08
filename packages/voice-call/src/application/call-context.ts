import type { CallError } from '../domain/errors'
import type { CallEvent } from '../domain/events'
import type { CallPhase } from '../domain/phase'
import type { Clock } from '../ports/clock'
import type { CallConfig } from './config'
import type { LatencyTracker } from './latency-metrics'
import type { CallPorts } from './session'

/** What the collaborators of a call share. Built by the session; collaborators never build it. */
export interface CallContext {
  readonly ports: CallPorts
  readonly config: CallConfig
  readonly clock: Clock
  readonly latency: LatencyTracker
  emit(event: CallEvent): void
  /** Milliseconds since the call started, on the call clock. */
  callTimeMs(): number
  getPhase(): CallPhase
  setPhase(phase: CallPhase): void
  /** Reports a failure. A fatal one also ends the call. */
  fail(error: CallError): void
  nextId(): string
}
