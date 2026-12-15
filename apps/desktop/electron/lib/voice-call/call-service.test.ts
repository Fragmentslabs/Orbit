import { describe, expect, it } from 'vitest'
import type { CallSession, CallEvent } from '@orbit/voice-call'
import type { ChatEvent } from '@shared/chat'
import { VOICE_DEFAULTS } from '@shared/voice'
import { CallService, toInt16, type CallHost } from './call-service'
import { CALL_CHANNELS } from './protocol'

class FakeSession implements CallSession {
  phase: CallSession['phase'] = 'idle'
  pushed = 0
  interrupts = 0
  hangUps = 0
  listener: (event: CallEvent) => void = () => {}
  async start() { this.phase = 'listening' }
  pushAudio() { this.pushed++ }
  interrupt() { this.interrupts++ }
  async hangUp() { this.hangUps++ }
  announced: string[] = []
  announce(note: string) { this.announced.push(note); return true }
  spoken: string[] = []
  speak(text: string) { this.spoken.push(text); return true }
  subscribe(listener: (event: CallEvent) => void) { this.listener = listener; return () => {} }
}

function setup(running = false) {
  const sessions: FakeSession[] = []
  const turns: unknown[] = []
  const logs: string[] = []
  const warmed: string[] = []
  let chatListener: (event: ChatEvent) => void = () => {}
  const service = new CallService({
    compose: async (input) => { turns.push(input.turn); const s = new FakeSession(); sessions.push(s); return s },
    voiceSettings: () => VOICE_DEFAULTS,
    isSessionRunning: () => running,
    subscribeChat: (l) => { chatListener = l; return () => {} },
    now: () => 0,
    log: (m) => logs.push(m),
    warmSpeech: () => warmed.push('warm'),
  })
  const makeHost = (id: number) => {
    const sent: Array<{ channel: string; payload: unknown }> = []
    let gone: () => void = () => {}
    const host: CallHost = { id, send: (channel, payload) => sent.push({ channel, payload }), onGone: (l) => { gone = l; return () => {} } }
    return { host, sent, close: () => gone() }
  }
  return { service, sessions, turns, logs, warmed, makeHost, chat: (e: ChatEvent) => chatListener(e) }
}

describe('CallService', () => {
  it('warms the speech engine when the call starts thinking, not while it listens', async () => {
    const t = setup()
    await t.service.start(t.makeHost(1).host, { sessionId: 's' })
    const emit = (phase: 'listening' | 'hearing' | 'thinking' | 'speaking') =>
      t.sessions[0].listener({ type: 'phase-changed', phase, previous: 'listening' } as never)
    emit('listening')
    emit('hearing')
    expect(t.warmed).toEqual([])
    emit('thinking')
    expect(t.warmed).toEqual(['warm'])
    emit('speaking')
    expect(t.warmed).toEqual(['warm'])
  })

  it('allows one call at a time', async () => {
    const t = setup()
    const a = t.makeHost(1)
    expect(await t.service.start(a.host, { sessionId: 's' })).toEqual({ ok: true })
    const second = await t.service.start(t.makeHost(2).host, { sessionId: 's2' })
    expect(second).toMatchObject({ ok: false, code: 'call-active' })
  })

  it('announces a note only in the call of that conversation', async () => {
    const t = setup()
    expect(t.service.announce('s', 'task done')).toBe(false)
    await t.service.start(t.makeHost(1).host, { sessionId: 's' })
    expect(t.service.announce('other', 'task done')).toBe(false)
    expect(t.service.announce('s', 'task done')).toBe(true)
    expect(t.sessions[0].announced).toEqual(['task done'])
  })

  it('the turn modes are read live: an update during the call, or just before it, reaches the next utterance', async () => {
    const t = setup()
    t.service.updateTurn(1, { options: { computer: true } })
    await t.service.start(t.makeHost(1).host, { sessionId: 's' })
    const read = t.turns[0] as () => { options?: { computer?: boolean; research?: boolean } } | undefined
    expect(read()).toEqual({ options: { computer: true } })
    t.service.updateTurn(1, { options: { computer: false, research: true } })
    expect(read()).toEqual({ options: { computer: false, research: true } })
    // another window cannot change them
    t.service.updateTurn(2, { options: { research: false } })
    expect(read()?.options?.research).toBe(true)
  })

  it('refuses when the chat session is running', async () => {
    const t = setup(true)
    expect(await t.service.start(t.makeHost(1).host, { sessionId: 's' })).toMatchObject({ ok: false, code: 'session-running' })
    expect(t.service.isActive()).toBe(false)
  })

  it('routes audio and interrupts only from the owner window', async () => {
    const t = setup()
    await t.service.start(t.makeHost(1).host, { sessionId: 's' })
    t.service.pushAudio(1, new Int16Array(320).buffer)
    t.service.pushAudio(2, new Int16Array(320).buffer)
    t.service.interrupt(2)
    t.service.interrupt(1)
    expect(t.sessions[0].pushed).toBe(1)
    expect(t.sessions[0].interrupts).toBe(1)
  })

  it('routes "read the rest" only from the owner window', async () => {
    const t = setup()
    await t.service.start(t.makeHost(1).host, { sessionId: 's' })
    expect(t.service.speak(2, 'resto')).toBe(false)
    expect(t.service.speak(1, 'resto')).toBe(true)
    expect(t.sessions[0].spoken).toEqual(['resto'])
  })

  it('hangs up when the window goes away and frees the slot', async () => {
    const t = setup()
    const a = t.makeHost(1)
    await t.service.start(a.host, { sessionId: 's' })
    a.close()
    await Promise.resolve()
    await Promise.resolve()
    expect(t.sessions[0].hangUps).toBe(1)
    expect(t.service.isActive()).toBe(false)
  })

  it('forwards events and logs the latency line', async () => {
    const t = setup()
    const a = t.makeHost(1)
    await t.service.start(a.host, { sessionId: 's' })
    t.sessions[0].listener({ type: 'latency', metrics: { turnId: 't', totalMs: 900, endpointingMs: 300, agentFirstTextMs: 400, voiceFirstAudioMs: 200 } })
    expect(t.logs).toEqual(['[voice-call] latency total=900ms endpointing=300ms agent=400ms voice=200ms'])
    expect(a.sent.some((m) => m.channel === CALL_CHANNELS.event)).toBe(true)
  })

  it('tells the UI when the call chat waits for an approval, and ignores other chats', async () => {
    const t = setup()
    const a = t.makeHost(1)
    await t.service.start(a.host, { sessionId: 's' })
    t.chat({ type: 'ask:done', sessionId: 's', requestId: 'r' })
    t.chat({ type: 'question', sessionId: 'other', requestId: 'r', questions: [] })
    expect(a.sent.filter((m) => m.channel === CALL_CHANNELS.needsAttention)).toHaveLength(0)
    t.chat({ type: 'question', sessionId: 's', requestId: 'r', questions: [] })
    expect(a.sent.find((m) => m.channel === CALL_CHANNELS.needsAttention)?.payload).toEqual({ kind: 'question' })
  })
})

describe('toInt16', () => {
  it('accepts ArrayBuffer, Buffer-like views and rejects the rest', () => {
    expect(toInt16(new Int16Array([1, 2]).buffer)?.length).toBe(2)
    expect(toInt16(new Uint8Array(new Int16Array([1, 2, 3]).buffer, 2, 4))?.[0]).toBe(2)
    expect(toInt16('x')).toBeNull()
  })
})
