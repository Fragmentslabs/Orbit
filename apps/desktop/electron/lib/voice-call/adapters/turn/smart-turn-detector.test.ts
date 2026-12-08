import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import type { PcmChunk } from '@orbit/voice-call'
import { SmartTurnDetector, type SmartTurnRunner } from './smart-turn-detector'
import { OnnxSmartTurnRunner } from './onnx-runner'
import { logMelFeatures } from './mel-features'
import { pcm16ToFloat } from './resample'
import reference from './fixtures/reference.json'

const chunk = (samples: Int16Array, sampleRate = 16000): PcmChunk => ({ samples, sampleRate, timestampMs: 0 })
const input = (audioTail: PcmChunk | null) => ({ audioTail, transcript: '', silenceMs: 600 })

function recorder(probability: number) {
  const calls: { length: number; shape: readonly number[] }[] = []
  const runner: SmartTurnRunner = {
    run: async (features, shape) => {
      calls.push({ length: features.length, shape })
      return probability
    },
  }
  return { runner, calls }
}

const tone = (rate: number, seconds: number) =>
  Int16Array.from({ length: rate * seconds }, (_, i) => Math.round(8000 * Math.sin((2 * Math.PI * 300 * i) / rate)))

describe('SmartTurnDetector', () => {
  it('abstains without audio, and does not call the model', async () => {
    const { runner, calls } = recorder(0.99)
    const verdict = await new SmartTurnDetector(runner).evaluate(input(null))
    expect(verdict).toEqual({ complete: false, confidence: 0 })
    expect(calls).toHaveLength(0)
  })

  it('abstains on audio shorter than 300 ms', async () => {
    const { runner, calls } = recorder(0.99)
    const verdict = await new SmartTurnDetector(runner).evaluate(input(chunk(tone(16000, 0).slice(0), 16000)))
    expect(verdict.confidence).toBe(0)
    const short = await new SmartTurnDetector(runner).evaluate(input(chunk(new Int16Array(4000))))
    expect(short).toEqual({ complete: false, confidence: 0 })
    expect(calls).toHaveLength(0)
  })

  it('feeds [1, 80, 800] features and applies the threshold', async () => {
    const { runner, calls } = recorder(0.7)
    const audio = chunk(tone(16000, 1))
    expect(await new SmartTurnDetector(runner).evaluate(input(audio))).toEqual({ complete: true, confidence: 0.7 })
    expect(await new SmartTurnDetector(runner, { threshold: 0.8 }).evaluate(input(audio))).toEqual({
      complete: false,
      confidence: 0.7,
    })
    expect(calls[0]).toEqual({ length: 80 * 800, shape: [1, 80, 800] })
  })

  it('treats a probability equal to the threshold as complete', async () => {
    const { runner } = recorder(0.5)
    expect((await new SmartTurnDetector(runner).evaluate(input(chunk(tone(16000, 1))))).complete).toBe(true)
  })

  it('accepts other sample rates and clamps odd model output', async () => {
    const { runner, calls } = recorder(1.7)
    const verdict = await new SmartTurnDetector(runner).evaluate(input(chunk(tone(48000, 1), 48000)))
    expect(verdict).toEqual({ complete: true, confidence: 1 })
    expect(calls[0].length).toBe(80 * 800)
    const nan = await new SmartTurnDetector(recorder(Number.NaN).runner).evaluate(input(chunk(tone(16000, 1))))
    expect(nan).toEqual({ complete: false, confidence: 0 })
  })

  it('propagates inference errors instead of guessing', async () => {
    const runner: SmartTurnRunner = { run: () => Promise.reject(new Error('boom')) }
    await expect(new SmartTurnDetector(runner).evaluate(input(chunk(tone(16000, 1))))).rejects.toThrow('boom')
  })
})

// End to end against the real model and the reference probabilities. Skipped when the model file
// (set SMART_TURN_MODEL, or it is looked up in the local spike virtualenv) or onnxruntime-node is missing.
const SPIKE =
  'C:/Users/deskn/Projects/Orbit-spike-voice/spikes/pipecat-voice/.venv/Lib/site-packages/pipecat/audio/turn/smart_turn/data/smart-turn-v3.2-cpu.onnx'
const modelFile = [process.env.SMART_TURN_MODEL, SPIKE].find((p) => p && fs.existsSync(p))
let ortAvailable = true
try {
  await import('onnxruntime-node')
} catch {
  ortAvailable = false
}

describe.skipIf(!modelFile || !ortAvailable)('SmartTurnDetector with the real model', () => {
  const runner = new OnnxSmartTurnRunner({ modelPath: path.resolve(modelFile ?? '') })
  const detector = new SmartTurnDetector(runner)

  it.each(reference.probabilities)('matches the reference probability for $name', async (clip) => {
    const bytes = Buffer.from(clip.pcm, 'base64')
    const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2)
    const verdict = await detector.evaluate(input(chunk(pcm)))
    console.info(`[${clip.name}] ours ${verdict.confidence.toFixed(6)} reference ${clip.probability.toFixed(6)}`)
    expect(Math.abs(verdict.confidence - clip.probability)).toBeLessThan(2e-3)
    expect(verdict.complete).toBe(clip.probability >= 0.5)
  })

  it('measures inference latency', async () => {
    const bytes = Buffer.from(reference.probabilities[0].pcm, 'base64')
    const pcm = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2)
    const features = logMelFeatures(pcm16ToFloat(pcm))
    await runner.run(features, [1, 80, 800])
    const runs = 10
    let t0 = performance.now()
    for (let i = 0; i < runs; i++) await runner.run(features, [1, 80, 800])
    const inferMs = (performance.now() - t0) / runs
    t0 = performance.now()
    for (let i = 0; i < runs; i++) await detector.evaluate(input(chunk(pcm)))
    const totalMs = (performance.now() - t0) / runs
    console.info(`inference ${inferMs.toFixed(1)} ms, evaluate total ${totalMs.toFixed(1)} ms`)
  })
})
