import type { CallEvent } from '@orbit/voice-call'
import type { CallEventMessage } from './protocol'

/** Turns an engine event into the serialisable message the UI reads; null for events it ignores. */
export function toEventMessage(event: CallEvent): CallEventMessage | null {
  switch (event.type) {
    case 'phase-changed':
      return { type: 'phase', phase: event.phase }
    case 'partial-transcript':
      return { type: 'partial', text: event.text }
    case 'turn-committed':
      return { type: 'turn', text: event.turn.text }
    case 'agent-text':
      return { type: 'agent-text', text: event.text }
    case 'agent-sentence':
      return { type: 'agent-sentence', displayText: event.displayText, spokenText: event.spokenText }
    case 'agent-sentence-audio':
      return { type: 'agent-sentence-audio', displayText: event.displayText, durationMs: event.durationMs }
    case 'agent-finished':
      return { type: 'agent-finished', text: event.text }
    case 'held-text':
      return { type: 'held', text: event.text }
    case 'speaking-started':
      return { type: 'speaking', speaking: true }
    case 'speaking-ended':
      return { type: 'speaking', speaking: false }
    case 'interrupted':
      return { type: 'interrupted', spokenText: event.spokenText }
    case 'error':
      return { type: 'error', code: event.error.code, message: event.error.message, fatal: event.error.fatal }
    case 'latency': {
      const m = event.metrics
      return {
        type: 'latency',
        totalMs: m.totalMs,
        endpointingMs: m.endpointingMs,
        agentMs: m.agentFirstTextMs,
        voiceMs: m.voiceFirstAudioMs,
      }
    }
    default:
      return null
  }
}

/** One greppable line per answer, for whoever is testing the call. */
export function formatLatencyLine(message: Extract<CallEventMessage, { type: 'latency' }>): string {
  const ms = (value: number | undefined): string => (value === undefined ? '-' : `${Math.round(value)}ms`)
  return `[voice-call] latency total=${ms(message.totalMs)} endpointing=${ms(message.endpointingMs)} agent=${ms(message.agentMs)} voice=${ms(message.voiceMs)}`
}
