import { describe, expect, it } from 'vitest'
import { FakeClock } from '../testing'
import { LatencyTracker } from './latency-metrics'

describe('LatencyTracker', () => {
  it('computes each span from its two marks', async () => {
    const clock = new FakeClock()
    const tracker = new LatencyTracker(clock)
    tracker.mark('lastSpeech')
    await clock.advance(700)
    tracker.mark('commit')
    await clock.advance(50)
    tracker.mark('finalTranscript')
    tracker.startAnswer()
    await clock.advance(400)
    tracker.markOnce('agentFirstText')
    tracker.markOnce('firstSentence')
    await clock.advance(120)
    tracker.markOnce('firstAudio')
    expect(tracker.report('t1')).toEqual({
      turnId: 't1',
      endpointingMs: 700,
      transcriptionMs: 50,
      agentFirstTextMs: 400,
      voiceFirstAudioMs: 120,
      totalMs: 1270,
    })
  })

  it('omits stages that did not happen and keeps the first of a once-mark', async () => {
    const clock = new FakeClock()
    const tracker = new LatencyTracker(clock)
    tracker.mark('lastSpeech')
    tracker.mark('commit')
    tracker.markOnce('firstAudio')
    await clock.advance(10)
    tracker.markOnce('firstAudio')
    expect(tracker.report('t')).toEqual({ turnId: 't', endpointingMs: 0, totalMs: 0 })
  })

  it('forgets the answer marks when a new answer starts', async () => {
    const clock = new FakeClock()
    const tracker = new LatencyTracker(clock)
    tracker.startAnswer()
    tracker.markOnce('firstAudio')
    expect(tracker.hasAudio()).toBe(true)
    tracker.startAnswer()
    expect(tracker.hasAudio()).toBe(false)
  })
})
