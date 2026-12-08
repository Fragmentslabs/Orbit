import type { CallEvent } from '@orbit/voice-call'
import type { CallUiPayload } from '@orbit/shared'

/** The engine's events the phone's screen cares about, slimmed for the wire; the rest map to null. */
export function callEventToWire(event: CallEvent): CallUiPayload | null {
  switch (event.type) {
    case 'phase-changed':
      return { kind: 'phase', phase: event.phase }
    case 'partial-transcript':
      return { kind: 'partial', text: event.text }
    case 'turn-committed':
      return { kind: 'turn', text: event.turn.text }
    case 'agent-text':
      return { kind: 'agent-text', text: event.text }
    case 'agent-sentence':
      return { kind: 'agent-sentence', text: event.displayText }
    case 'agent-finished':
      return { kind: 'agent-finished', text: event.text }
    case 'interrupted':
      return { kind: 'interrupted', spokenText: event.spokenText }
    case 'latency':
      return { kind: 'latency', totalMs: event.metrics.totalMs }
    case 'error':
      return { kind: 'error', code: event.error.code, message: event.error.message, fatal: event.error.fatal }
    default:
      return null
  }
}
