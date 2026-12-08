import { describe, expect, it } from 'vitest'
import {
  PlaybackCore,
  playedFromPosition,
  type PlaybackReport,
  type SegmentPlayer,
} from './call-playback-core'

function setup() {
  let now = 0
  const timers: Array<{ fn: () => void; ms: number; live: boolean }> = []
  const calls: string[] = []
  const reports: PlaybackReport[] = []
  const player: SegmentPlayer = {
    addSegment: (_w, i) => calls.push(`add${i}`),
    playFrom: (i) => calls.push(`play${i}`),
    clear: () => calls.push('clear'),
  }
  const core = new PlaybackCore({
    player,
    toWav: (s) => `wav${s.length}`,
    onReport: (r) => reports.push(r),
    now: () => now,
    schedule: (fn, ms) => {
      const t = { fn, ms, live: true }
      timers.push(t)
      return () => {
        t.live = false
      }
    },
  })
  const runTimers = () => timers.filter((t) => t.live).forEach((t) => ((t.live = false), t.fn()))
  return { core, calls, reports, runTimers, tick: (ms: number) => (now += ms) }
}

const chunk = (epoch: number, seq: number, ms: number, rate = 24000) => ({
  epoch,
  seq,
  sampleRate: rate,
  samples: new Int16Array((rate * ms) / 1000),
})

describe('playedFromPosition', () => {
  it('adds whole segments and the time inside the current one', () => {
    expect(playedFromPosition([240, 240, 120], 1, 0.1)).toBe(340)
    expect(playedFromPosition([240], 0, 9)).toBe(240)
    expect(playedFromPosition([], 0, 1)).toBe(0)
  })
})

describe('PlaybackCore', () => {
  it('merges a burst of chunks into one segment and starts playing', () => {
    const t = setup()
    t.core.receive(chunk(0, 0, 120))
    expect(t.calls).toEqual([])
    t.core.receive(chunk(0, 1, 120))
    expect(t.calls).toEqual(['add0', 'play0'])
    expect(t.core.active).toBe(true)
  })

  it('cuts a short burst when it ends', () => {
    const t = setup()
    t.core.receive(chunk(0, 0, 120))
    t.runTimers()
    expect(t.calls).toEqual(['add0', 'play0'])
  })

  it('drops stale epochs and out-of-order chunks; a newer epoch clears the old audio', () => {
    const t = setup()
    t.core.receive(chunk(0, 0, 240))
    t.core.receive(chunk(0, 0, 240))
    expect(t.calls).toEqual(['add0', 'play0'])
    t.core.flush(1)
    t.core.receive(chunk(0, 1, 240))
    expect(t.calls).toEqual(['add0', 'play0', 'clear'])
    expect(t.core.currentEpoch).toBe(1)
    expect(t.core.active).toBe(false)
    t.core.receive(chunk(1, 0, 240))
    expect(t.calls.slice(-2)).toEqual(['add0', 'play0'])
  })

  it('reports what was heard, with the drain at the end', () => {
    const t = setup()
    t.core.receive(chunk(0, 0, 240))
    t.core.receive(chunk(0, 1, 240))
    t.core.onStatus({ index: 0, timeSec: 0.1, playing: true, finished: false })
    expect(t.reports.at(-1)).toMatchObject({ epoch: 0, playedMs: 100, upToSeq: 1, playing: true })
    t.core.onStatus({ index: 1, timeSec: 0.24, playing: false, finished: true })
    expect(t.reports.at(-1)).toMatchObject({ playedMs: 480, playing: false })
    expect(t.core.active).toBe(false)
  })

  it('restarts the playlist when it ran dry before the next segment', () => {
    const t = setup()
    t.core.receive(chunk(0, 0, 240))
    t.core.onStatus({ index: 0, timeSec: 0.24, playing: false, finished: true })
    t.core.receive(chunk(0, 1, 240))
    expect(t.calls.slice(-2)).toEqual(['add1', 'play1'])
  })

  it('does not flood reports while only the position moves', () => {
    const t = setup()
    t.core.receive(chunk(0, 0, 240))
    t.core.onStatus({ index: 0, timeSec: 0.01, playing: true, finished: false })
    const before = t.reports.length
    t.tick(10)
    t.core.onStatus({ index: 0, timeSec: 0.02, playing: true, finished: false })
    expect(t.reports.length).toBe(before)
    t.tick(100)
    t.core.onStatus({ index: 0, timeSec: 0.12, playing: true, finished: false })
    expect(t.reports.length).toBe(before + 1)
  })
})
