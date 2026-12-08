import { describe, expect, it, vi } from 'vitest'
import { describeVadConformance, silence, toChunks, voicedTone } from '../testing/conformance'
import { pcmLevel } from './level'
import { createSherpaClassifier, SILERO_WINDOW, type SherpaVadInstance, type SherpaVadModule } from './sherpa-classifier'
import { SileroVad, type FrameClassifier } from './silero-vad'

/** Stands in for the model: loud window = speech. Records the windows it was handed. */
class FakeClassifier implements FrameClassifier {
  readonly windowSize = SILERO_WINDOW
  windows: Float32Array[] = []
  resets = 0
  classify(window: Float32Array): number {
    this.windows.push(window)
    const pcm = Int16Array.from(window, (v) => Math.round(v * 32768))
    return pcmLevel(pcm) > 0.35 ? 0.95 : 0.05
  }
  reset(): void {
    this.resets++
  }
}

describeVadConformance('SileroVad (fake classifier)', () => new SileroVad({ classifier: new FakeClassifier() }))

describe('SileroVad', () => {
  it('feeds the model only complete windows of the exact size, whatever the chunk size', () => {
    const classifier = new FakeClassifier()
    const vad = new SileroVad({ classifier })
    for (const chunk of toChunks(voicedTone(200, 16000), 16000, 100)) vad.analyze(chunk)
    expect(classifier.windows.length).toBe(Math.floor(3200 / SILERO_WINDOW))
    expect(classifier.windows.every((w) => w.length === SILERO_WINDOW)).toBe(true)
  })

  it('converts samples to floats in -1..1', () => {
    const classifier = new FakeClassifier()
    const vad = new SileroVad({ classifier })
    vad.analyze({ samples: new Int16Array(SILERO_WINDOW).fill(16384), sampleRate: 16000, timestampMs: 0 })
    expect(classifier.windows[0][0]).toBeCloseTo(0.5)
  })

  it('resets the model context with the detector', () => {
    const classifier = new FakeClassifier()
    new SileroVad({ classifier }).reset()
    expect(classifier.resets).toBe(1)
  })

  it('needs consecutive speech windows to start and a hangover to stop', () => {
    const scripted: number[] = [0.9, 0.1, 0.9, 0.9, 0.1, 0.1, 0.1]
    const classifier: FrameClassifier = { windowSize: 4, classify: () => scripted.shift() ?? 0, reset: () => {} }
    const vad = new SileroVad({ classifier, onsetWindows: 2, hangoverWindows: 3 })
    const verdicts = [...scripted].map(() => vad.analyze({ samples: new Int16Array(4), sampleRate: 16000, timestampMs: 0 }).isSpeech)
    expect(verdicts).toEqual([false, false, false, true, true, true, false])
  })

  it('treats a non-finite probability as silence', () => {
    const classifier: FrameClassifier = { windowSize: 4, classify: () => Number.NaN, reset: () => {} }
    const result = new SileroVad({ classifier }).analyze({ samples: new Int16Array(8), sampleRate: 16000, timestampMs: 0 })
    expect(result).toEqual({ probability: 0, isSpeech: false })
  })

  it('rejects audio at a different rate', () => {
    expect(() => new SileroVad({ classifier: new FakeClassifier() }).analyze({ samples: silence(10, 8000), sampleRate: 8000, timestampMs: 0 })).toThrow(RangeError)
  })
})

describe('createSherpaClassifier', () => {
  function fakeSherpa() {
    const instances: { config: Record<string, unknown>; detected: boolean; queue: number; waveforms: number }[] = []
    const sherpa: SherpaVadModule = {
      Vad: class implements SherpaVadInstance {
        state = { config: {} as Record<string, unknown>, detected: false, queue: 0, waveforms: 0 }
        constructor(config: Record<string, unknown>) {
          this.state.config = config
          instances.push(this.state)
        }
        acceptWaveform(samples: Float32Array) {
          this.state.waveforms++
          this.state.detected = samples[0] > 0.1
          this.state.queue += this.state.detected ? 1 : 0
        }
        isDetected() {
          return this.state.detected
        }
        isEmpty() {
          return this.state.queue === 0
        }
        pop() {
          this.state.queue--
        }
      },
    }
    return { sherpa, instances }
  }

  it('configures Silero on the model file and reports 1 or 0 per window', () => {
    const { sherpa, instances } = fakeSherpa()
    const classifier = createSherpaClassifier({ sherpa, modelPath: 'C:/models/silero_vad.onnx' })
    expect(classifier.windowSize).toBe(512)
    expect((instances[0].config.sileroVad as { model: string }).model).toBe('C:/models/silero_vad.onnx')
    expect(classifier.classify(new Float32Array(512).fill(0.5))).toBe(1)
    expect(classifier.classify(new Float32Array(512))).toBe(0)
    expect(instances[0].queue).toBe(0)
  })

  it('drops the context by creating a fresh detector on reset', () => {
    const { sherpa, instances } = fakeSherpa()
    const classifier = createSherpaClassifier({ sherpa, modelPath: 'm.onnx' })
    classifier.reset()
    expect(instances).toHaveLength(2)
  })

  it('works end to end under SileroVad', () => {
    const { sherpa } = fakeSherpa()
    const vad = new SileroVad({ classifier: createSherpaClassifier({ sherpa, modelPath: 'm.onnx' }) })
    const loud = new Int16Array(512 * 6).fill(20000)
    const log = vi.fn()
    log(vad.analyze({ samples: loud, sampleRate: 16000, timestampMs: 0 }))
    expect(log.mock.calls[0][0]).toEqual({ probability: 1, isSpeech: true })
  })
})
