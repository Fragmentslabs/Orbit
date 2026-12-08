import type { CallUiPayload } from '@orbit/shared'

export type RealtimePhase = 'listening' | 'thinking' | 'speaking'

export interface RealtimeCaption {
  who: 'you' | 'agent'
  text: string
}

export interface RealtimeCallState {
  phase: RealtimePhase
  caption: RealtimeCaption | null
  /** Set when the desktop reports a failure the call cannot survive. */
  fatalError: string | null
  /** The desktop said the call is over. */
  ended: boolean
}

export const initialRealtimeState: RealtimeCallState = {
  phase: 'listening',
  caption: null,
  fatalError: null,
  ended: false,
}

/** Folds one engine event (as mirrored by `call:event`) into what the call screen shows. */
export function reduceRealtimeCall(state: RealtimeCallState, event: CallUiPayload): RealtimeCallState {
  switch (event.kind) {
    case 'phase':
      if (event.phase === 'ended') return { ...state, ended: true }
      if (event.phase === 'thinking' || event.phase === 'speaking') return { ...state, phase: event.phase }
      // The turn is back to the person: a new answer starts a fresh agent caption.
      return { ...state, phase: 'listening', caption: state.caption?.who === 'agent' ? null : state.caption }
    case 'partial':
      return { ...state, caption: event.text ? { who: 'you', text: event.text } : null }
    case 'turn':
      return { ...state, caption: { who: 'you', text: event.text } }
    case 'agent-sentence': {
      const previous = state.caption?.who === 'agent' ? state.caption.text : ''
      return { ...state, caption: { who: 'agent', text: previous ? `${previous} ${event.text}` : event.text } }
    }
    case 'interrupted':
      return { ...state, caption: null }
    case 'error':
      return event.fatal ? { ...state, fatalError: event.message } : state
    default:
      return state
  }
}

/** Round-trip time bookkeeping: the last pong answers the ping sent at `t`. */
export function rttFromPong(sentAt: number, now: number): number {
  return Math.max(0, Math.round(now - sentAt))
}
