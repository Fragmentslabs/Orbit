import { describe, expect, it } from "vitest"
import { PlaybackScheduler, type SchedulerContext, type SchedulerSource } from "./playback-scheduler"

class FakeContext implements SchedulerContext {
  currentTime = 0
  destination = {}
  started: Array<{ when: number; stopped: boolean }> = []
  createBuffer() {
    return { copyToChannel: () => {} }
  }
  createBufferSource(): SchedulerSource {
    const entry = { when: -1, stopped: false }
    this.started.push(entry)
    return { buffer: null, connect: () => {}, start: (when) => (entry.when = when), stop: () => (entry.stopped = true) }
  }
}
const pcm = (ms: number) => new Int16Array(16 * ms)

describe("PlaybackScheduler", () => {
  it("places chunks back to back with no gap", () => {
    const ctx = new FakeContext()
    const s = new PlaybackScheduler(ctx)
    s.enqueue(pcm(100), 16000)
    s.enqueue(pcm(100), 16000)
    expect(ctx.started[1].when).toBeCloseTo(ctx.started[0].when + 0.1, 6)
  })

  it("counts played time while playing, up to the queued audio", () => {
    const ctx = new FakeContext()
    const s = new PlaybackScheduler(ctx)
    s.enqueue(pcm(1000), 16000)
    ctx.currentTime = 0.53
    expect(s.playedMs()).toBe(500)
    ctx.currentTime = 5
    expect(s.playedMs()).toBe(1000)
  })

  it("excludes the silence between two segments", () => {
    const ctx = new FakeContext()
    const s = new PlaybackScheduler(ctx)
    s.enqueue(pcm(200), 16000)
    ctx.currentTime = 3
    s.enqueue(pcm(200), 16000)
    ctx.currentTime = 3.13
    expect(s.playedMs()).toBe(300)
  })

  it("emits started, rate-limited progress and drained acks", () => {
    const ctx = new FakeContext()
    const s = new PlaybackScheduler(ctx)
    s.enqueue(pcm(500), 16000)
    expect(s.tick()?.state).toBe("started")
    ctx.currentTime = 0.05
    expect(s.tick()).toBeNull()
    ctx.currentTime = 0.15
    expect(s.tick()?.state).toBe("progress")
    ctx.currentTime = 1
    expect(s.tick()).toMatchObject({ state: "drained", chunks: 1, playedMs: 500 })
    expect(s.tick()).toBeNull()
  })

  it("flush stops every source and resets the clock of played audio", () => {
    const ctx = new FakeContext()
    const s = new PlaybackScheduler(ctx)
    s.enqueue(pcm(500), 16000)
    s.enqueue(pcm(500), 16000)
    ctx.currentTime = 0.3
    s.flush()
    expect(ctx.started.every((e) => e.stopped)).toBe(true)
    expect(s.playedMs()).toBe(0)
    expect(s.playing).toBe(false)
  })
})
