import { describe, expect, it } from 'vitest'
import { IpcSink } from './ipc-sink'
import type { AudioOutMessage, FlushMessage, PlaybackAck } from './protocol'

function setup() {
  let now = 0
  const audio: AudioOutMessage[] = []
  const flushes: FlushMessage[] = []
  const sink = new IpcSink({ sendAudio: (m) => audio.push(m), sendFlush: (m) => flushes.push(m) }, { now: () => now })
  const chunk = (ms: number) => ({ samples: new Int16Array(16 * ms), sampleRate: 16000, timestampMs: 0 })
  const ack = (a: Partial<PlaybackAck>): void =>
    sink.handleAck({ epoch: 0, state: 'progress', chunks: 0, playedMs: 0, ...a })
  return { sink, audio, flushes, chunk, ack, advance: (ms: number) => (now += ms) }
}

describe('IpcSink', () => {
  it('sends numbered copies of the chunks', () => {
    const { sink, audio, chunk } = setup()
    sink.play(chunk(100))
    sink.play(chunk(100))
    expect(audio.map((m) => m.seq)).toEqual([0, 1])
    expect(audio[0].pcm.length).toBe(1600)
  })

  it('reports played time from acks and interpolates between them', () => {
    const { sink, chunk, ack, advance } = setup()
    sink.play(chunk(1000))
    ack({ state: 'started' })
    advance(100)
    expect(sink.playedMs()).toBe(100)
    ack({ state: 'progress', playedMs: 200 })
    advance(50)
    expect(sink.playedMs()).toBe(250)
    advance(5000)
    expect(sink.playedMs()).toBe(1000)
  })

  it('notifies when playback starts', () => {
    const { sink, chunk, ack } = setup()
    let started = 0
    sink.onPlaybackStarted(() => started++)
    sink.play(chunk(100))
    ack({ state: 'started' })
    expect(started).toBe(1)
  })

  it('resolves whenDrained only after every chunk was played', async () => {
    const { sink, chunk, ack } = setup()
    sink.play(chunk(100))
    sink.play(chunk(100))
    let done = false
    void sink.whenDrained().then(() => (done = true))
    ack({ state: 'started' })
    ack({ state: 'drained', chunks: 1, playedMs: 100 })
    await Promise.resolve()
    expect(done).toBe(false)
    ack({ state: 'drained', chunks: 2, playedMs: 200 })
    await Promise.resolve()
    expect(done).toBe(true)
  })

  it('flush bumps the epoch, resets time, releases waiters and ignores late acks', async () => {
    const { sink, flushes, chunk, ack } = setup()
    sink.play(chunk(500))
    ack({ state: 'started' })
    const drained = sink.whenDrained()
    sink.flush()
    await drained
    expect(flushes).toEqual([{ epoch: 1 }])
    ack({ epoch: 0, state: 'progress', playedMs: 400 })
    expect(sink.playedMs()).toBe(0)
  })
})
