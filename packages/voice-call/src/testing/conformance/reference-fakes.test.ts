import type { AgentEvent, AgentPort } from '../../ports/agent'
import type { SpeechToText } from '../../ports/stt'
import type { TextToSpeech } from '../../ports/tts'
import type { VoiceActivityDetector } from '../../ports/vad'
import { describeAgentConformance } from './agent'
import { toChunks, voicedTone } from './signals'
import { describeSpeechToTextConformance } from './stt'
import { describeTextToSpeechConformance } from './tts'
import { describeVadConformance } from './vad'

/**
 * The suites run against the simplest possible implementations, so a suite that is wrong (too
 * strict, or impossible to satisfy) fails here, not in somebody's adapter.
 */

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function fakeStt(): SpeechToText {
  return {
    id: 'fake-stt',
    sampleRate: 16000,
    async open() {
      let samples = 0
      let done = false
      const listeners = new Set<(text: string) => void>()
      return {
        push(chunk) {
          if (done) return
          samples += chunk.samples.length
          for (const listener of listeners) listener('hel')
        },
        onPartial(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        async finish() {
          done = true
          return { text: samples > 0 ? 'hello' : '' }
        },
        cancel() {
          done = true
        },
      }
    },
  }
}

describeSpeechToTextConformance('reference fake', fakeStt, {
  speech: { chunks: toChunks(voicedTone(300, 16000), 16000, 480), expectedText: 'hello' },
})

function fakeTts(endless: boolean): TextToSpeech {
  return {
    id: 'fake-tts',
    async *synthesize(_request, signal) {
      for (let i = 0; endless || i < 3; i++) {
        if (signal.aborted) return
        yield { samples: new Int16Array(240).fill(10), sampleRate: 24000, timestampMs: i * 10 }
        await sleep(1)
      }
    },
  }
}

describeTextToSpeechConformance('reference fake', (scenario) => fakeTts(scenario === 'endless'))

function fakeAgent(scenario: 'reply' | 'slow' | 'failing'): AgentPort {
  return {
    async *ask(request): AsyncGenerator<AgentEvent> {
      if (request.signal.aborted) return
      if (scenario === 'failing') throw new Error('agent failed')
      if (scenario === 'slow') {
        while (!request.signal.aborted) {
          yield { type: 'text-delta', text: 'word ' }
          await sleep(2)
        }
        return
      }
      yield { type: 'text-delta', text: 'Checking. ' }
      yield { type: 'tool-started', name: 'search' }
      yield { type: 'tool-finished', name: 'search' }
      yield { type: 'text-delta', text: 'Done.' }
      yield { type: 'done', text: 'Checking. Done.' }
    },
    async commitSpoken() {},
  }
}

describeAgentConformance('reference fake', fakeAgent)

/** Loudness detector on fixed 160-sample frames with a hangover: the minimum a VAD needs to be. */
function fakeVad(): VoiceActivityDetector {
  const FRAME = 160
  let pending: number[] = []
  let speaking = false
  let quietFrames = 0
  let loudFrames = 0
  let probability = 0
  return {
    id: 'fake-vad',
    sampleRate: 16000,
    analyze(chunk) {
      pending.push(...chunk.samples)
      while (pending.length >= FRAME) {
        const frame = pending.splice(0, FRAME)
        const rms = Math.sqrt(frame.reduce((sum, s) => sum + s * s, 0) / FRAME)
        const loud = rms > 1500
        probability = loud ? 0.9 : 0.05
        loudFrames = loud ? loudFrames + 1 : 0
        if (loud) {
          if (loudFrames >= 3) speaking = true
          quietFrames = 0
        } else if (speaking && ++quietFrames > 25) speaking = false
      }
      return { probability, isSpeech: speaking }
    },
    reset() {
      pending = []
      speaking = false
      quietFrames = 0
      loudFrames = 0
      probability = 0
    },
  }
}

describeVadConformance('reference fake', fakeVad)
