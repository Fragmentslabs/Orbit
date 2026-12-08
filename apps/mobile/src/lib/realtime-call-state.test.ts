import { describe, expect, it } from 'vitest'
import { initialRealtimeState, reduceRealtimeCall, rttFromPong } from './realtime-call-state'

describe('reduceRealtimeCall', () => {
  it('maps wire phases to the three the screen knows', () => {
    let s = reduceRealtimeCall(initialRealtimeState, { kind: 'phase', phase: 'thinking' })
    expect(s.phase).toBe('thinking')
    s = reduceRealtimeCall(s, { kind: 'phase', phase: 'speaking' })
    expect(s.phase).toBe('speaking')
    s = reduceRealtimeCall(s, { kind: 'phase', phase: 'hearing' })
    expect(s.phase).toBe('listening')
  })

  it('shows what you say, then builds the agent caption sentence by sentence', () => {
    let s = reduceRealtimeCall(initialRealtimeState, { kind: 'partial', text: 'hel' })
    expect(s.caption).toEqual({ who: 'you', text: 'hel' })
    s = reduceRealtimeCall(s, { kind: 'turn', text: 'hello' })
    s = reduceRealtimeCall(s, { kind: 'agent-sentence', text: 'Hi.' })
    s = reduceRealtimeCall(s, { kind: 'agent-sentence', text: 'How are you?' })
    expect(s.caption).toEqual({ who: 'agent', text: 'Hi. How are you?' })
    s = reduceRealtimeCall(s, { kind: 'phase', phase: 'listening' })
    expect(s.caption).toBeNull()
  })

  it('records fatal errors only, and the end of the call', () => {
    expect(reduceRealtimeCall(initialRealtimeState, { kind: 'error', code: 'x', message: 'm', fatal: false }).fatalError).toBeNull()
    expect(reduceRealtimeCall(initialRealtimeState, { kind: 'error', code: 'x', message: 'm', fatal: true }).fatalError).toBe('m')
    expect(reduceRealtimeCall(initialRealtimeState, { kind: 'phase', phase: 'ended' }).ended).toBe(true)
  })

  it('computes the round trip', () => {
    expect(rttFromPong(1000, 1042)).toBe(42)
    expect(rttFromPong(1000, 900)).toBe(0)
  })
})
