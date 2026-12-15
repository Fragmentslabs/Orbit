import { describe, expect, it, vi } from 'vitest'
import type { AudioSink, CallEvent, CallSession, PcmChunk } from '@orbit/voice-call'
import { encodePcm16, type CompanionEvent, type CompanionRequest } from '@orbit/shared'
import { CompanionCallHub, type CallPeerIo, type CallRequest } from './companion-call-hub'

class FakeSession implements CallSession {
  phase: CallSession['phase'] = 'idle'
  pushed: PcmChunk[] = []
  interrupts = 0
  hangUps = 0
  started = false
  private listeners = new Set<(e: CallEvent) => void>()
  constructor(readonly sink: AudioSink) {}
  async start() {
    this.started = true
  }
  pushAudio(chunk: PcmChunk) {
    this.pushed.push(chunk)
  }
  interrupt() {
    this.interrupts++
  }
  announce() {
    return false
  }
  speak() {
    return false
  }
  async hangUp() {
    this.hangUps++
  }
  subscribe(l: (e: CallEvent) => void) {
    this.listeners.add(l)
    return () => this.listeners.delete(l)
  }
  emit(e: CallEvent) {
    for (const l of this.listeners) l(e)
  }
  get listenerCount() {
    return this.listeners.size
  }
}

function setup(opts: { allowFullDuplex?: boolean; factory?: boolean } = {}) {
  let clock = 1000
  const sent: CompanionEvent[] = []
  const responses: Array<{ ok: boolean; data?: unknown; error?: string }> = []
  const sessions: FakeSession[] = []
  const io: CallPeerIo = {
    send: (e) => sent.push(e),
    respond: (_id, ok, data, error) => responses.push({ ok, data, error }),
  }
  const hub = new CompanionCallHub({
    allowFullDuplex: opts.allowFullDuplex,
    now: () => clock,
    getFactory: () =>
      opts.factory === false
        ? null
        : (sink) => {
            const s = new FakeSession(sink)
            sessions.push(s)
            return s
          },
  })
  const key = {}
  const call = (req: CompanionRequest) => hub.handle(key, io, 'r1', req as CallRequest)
  return { hub, key, io, sent, responses, sessions, call, tick: (ms: number) => (clock += ms) }
}

async function started(opts: Parameters<typeof setup>[0] = {}) {
  const t = setup(opts)
  await t.call({ type: 'call:start', sessionId: 's1' })
  const callId = (t.responses[0].data as { callId: string }).callId
  return { ...t, callId, session: t.sessions[0] }
}

const chunk = (n: number, rate = 24000): PcmChunk => ({ samples: new Int16Array(n).fill(7), sampleRate: rate, timestampMs: 0 })
const frame = (callId: string, seq: number, n = 320) =>
  ({ type: 'call:audio', callId, seq, pcm: encodePcm16(new Int16Array(n).fill(5)) }) as CompanionRequest

describe('call start', () => {
  it('starts the session and answers with the accepted mode', async () => {
    const t = await started()
    expect(t.session.started).toBe(true)
    expect(t.responses[0]).toMatchObject({ ok: true, data: { fullDuplex: false, uplinkSampleRate: 16000 } })
  })

  it('refuses without a factory and does not accept full duplex unless allowed', async () => {
    const none = setup({ factory: false })
    await none.call({ type: 'call:start', sessionId: 's' })
    expect(none.responses[0]).toMatchObject({ ok: false, error: 'call_unavailable' })
    const refused = await started()
    expect(refused.responses[0].data).toMatchObject({ fullDuplex: false })
    const t = setup({ allowFullDuplex: true })
    await t.call({ type: 'call:start', sessionId: 's', fullDuplex: true })
    expect(t.responses[0].data).toMatchObject({ fullDuplex: true })
  })

  it('replaces an earlier call of the same socket', async () => {
    const t = await started()
    await t.call({ type: 'call:start', sessionId: 's2' })
    expect(t.sessions[0].hangUps).toBe(1)
    expect(t.hub.activeCount).toBe(1)
    expect(t.sent).toContainEqual({ type: 'call:ended', callId: t.callId, reason: 'replaced' })
  })
})

describe('uplink', () => {
  it('reaches pushAudio with a running timestamp', async () => {
    const t = await started()
    await t.call(frame(t.callId, 0))
    await t.call(frame(t.callId, 1))
    expect(t.session.pushed.map((c) => c.timestampMs)).toEqual([0, 20])
    expect(t.session.pushed[0]).toMatchObject({ sampleRate: 16000 })
  })

  it('drops malformed, stale and foreign frames, bridges small gaps with silence', async () => {
    const t = await started()
    await t.call({ type: 'call:audio', callId: t.callId, seq: 0, pcm: '!!' })
    await t.call(frame('other', 0))
    await t.call(frame(t.callId, 0))
    await t.call(frame(t.callId, 0))
    expect(t.session.pushed).toHaveLength(1)
    await t.call(frame(t.callId, 3))
    // Two lost frames became 640 samples of silence, then the real one.
    expect(t.session.pushed.map((c) => c.samples.length)).toEqual([320, 640, 320])
    expect(t.session.pushed[1].samples.every((s) => s === 0)).toBe(true)
  })

  it('drops microphone frames while the phone is still playing (half duplex)', async () => {
    const t = await started()
    t.session.sink.play(chunk(2400))
    await t.call(frame(t.callId, 0))
    expect(t.session.pushed).toHaveLength(0)
    t.session.sink.flush()
    await t.call(frame(t.callId, 1))
    expect(t.session.pushed).toHaveLength(1)
  })

  it('keeps taking frames during playback in full duplex', async () => {
    const t = setup({ allowFullDuplex: true })
    await t.call({ type: 'call:start', sessionId: 's', fullDuplex: true })
    const callId = (t.responses[0].data as { callId: string }).callId
    t.sessions[0].sink.play(chunk(2400))
    await t.call(frame(callId, 0))
    expect(t.sessions[0].pushed).toHaveLength(1)
  })

  it('forwards interrupt and answers ping', async () => {
    const t = await started()
    await t.call({ type: 'call:interrupt', callId: t.callId })
    await t.call({ type: 'call:ping', callId: t.callId, t: 42 })
    expect(t.session.interrupts).toBe(1)
    expect(t.sent).toContainEqual({ type: 'call:pong', callId: t.callId, t: 42 })
  })
})

describe('downlink', () => {
  it('sends ordered 120 ms pieces with their own sample rate', async () => {
    const t = await started()
    t.session.sink.play(chunk(24000 * 0.3))
    const out = t.sent.filter((e) => e.type === 'call:audio-out')
    expect(out.map((e) => (e as { seq: number }).seq)).toEqual([0, 1, 2])
    expect(out[0]).toMatchObject({ epoch: 0, sampleRate: 24000 })
  })

  it('flush tells the phone, starts a new epoch and resolves drain waiters', async () => {
    const t = await started()
    t.session.sink.play(chunk(2400))
    const drained = vi.fn()
    void t.session.sink.whenDrained().then(drained)
    await Promise.resolve()
    expect(drained).not.toHaveBeenCalled()
    t.session.sink.flush()
    await Promise.resolve()
    expect(drained).toHaveBeenCalled()
    expect(t.sent).toContainEqual({ type: 'call:flush', callId: t.callId, epoch: 1 })
    t.session.sink.play(chunk(2400))
    expect(t.sent.at(-1)).toMatchObject({ type: 'call:audio-out', epoch: 1, seq: 0 })
  })

  it('derives playedMs, playback start and drain from the acks', async () => {
    const t = await started()
    const started1 = vi.fn()
    t.session.sink.onPlaybackStarted(started1)
    t.session.sink.play(chunk(24000)) // 1000 ms in 9 pieces (0..8)
    expect(t.session.sink.playedMs()).toBe(0)
    await t.call({ type: 'call:playback', callId: t.callId, epoch: 0, playedMs: 100, upToSeq: 8, playing: true })
    expect(started1).toHaveBeenCalledTimes(1)
    t.tick(50)
    expect(t.session.sink.playedMs()).toBe(150)
    // A report of an older epoch is ignored.
    await t.call({ type: 'call:playback', callId: t.callId, epoch: 7, playedMs: 999, upToSeq: 8, playing: true })
    const drained = vi.fn()
    void t.session.sink.whenDrained().then(drained)
    await t.call({ type: 'call:playback', callId: t.callId, epoch: 0, playedMs: 1000, upToSeq: 8, playing: false })
    await Promise.resolve()
    expect(drained).toHaveBeenCalled()
    expect(t.session.sink.playedMs()).toBe(1000)
    expect(started1).toHaveBeenCalledTimes(1)
  })
})

describe('lifecycle', () => {
  it('mirrors engine events for the screen', async () => {
    const t = await started()
    t.session.emit({ type: 'phase-changed', phase: 'listening', previous: 'idle' })
    t.session.emit({ type: 'speech-started', atMs: 1 })
    expect(t.sent.filter((e) => e.type === 'call:event')).toEqual([
      { type: 'call:event', callId: t.callId, event: { kind: 'phase', phase: 'listening' } },
    ])
  })

  it('hangs the session up and frees everything when the socket closes', async () => {
    const t = await started()
    const drained = vi.fn()
    t.session.sink.play(chunk(2400))
    void t.session.sink.whenDrained().then(drained)
    await t.hub.closePeer(t.key)
    expect(t.session.hangUps).toBe(1)
    expect(t.session.listenerCount).toBe(0)
    expect(t.hub.activeCount).toBe(0)
    await Promise.resolve()
    expect(drained).toHaveBeenCalled()
    // Nothing is sent to a gone socket, and a late frame is harmless.
    expect(t.sent.some((e) => e.type === 'call:ended')).toBe(false)
    await t.call(frame(t.callId, 5))
    await t.hub.closePeer(t.key)
    expect(t.session.hangUps).toBe(1)
  })

  it('ends on hangup and on a fatal engine error', async () => {
    const t = await started()
    await t.call({ type: 'call:hangup', callId: t.callId })
    expect(t.session.hangUps).toBe(1)
    expect(t.hub.activeCount).toBe(0)
    const u = await started()
    u.session.emit({ type: 'error', error: { code: 'stt-unavailable', message: 'x', fatal: true } })
    await Promise.resolve()
    expect(u.sent).toContainEqual({ type: 'call:ended', callId: u.callId, reason: 'error' })
    expect(u.hub.activeCount).toBe(0)
  })

  it('closing during start does not leave a running session', async () => {
    let release: (s: FakeSession) => void = () => {}
    const sent: CompanionEvent[] = []
    const io: CallPeerIo = { send: (e) => sent.push(e), respond: () => {} }
    const hub = new CompanionCallHub({
      getFactory: () => () => new Promise<FakeSession>((r) => (release = r)),
    })
    const key = {}
    const starting = hub.handle(key, io, 'r', { type: 'call:start', sessionId: 's' })
    await hub.closePeer(key)
    const session = new FakeSession({} as AudioSink)
    release(session)
    await starting
    expect(session.hangUps).toBe(1)
    expect(session.started).toBe(false)
    expect(hub.activeCount).toBe(0)
  })
})
