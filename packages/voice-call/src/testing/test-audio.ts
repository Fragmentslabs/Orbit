import type { PcmChunk } from '../domain/audio'

export const TEST_SAMPLE_RATE = 16000
/** Amplitude `FakeVad` treats as speech. */
export const SPEECH_AMPLITUDE = 8000

/** `ms` of digital silence. */
export function silenceChunk(ms: number, sampleRate = TEST_SAMPLE_RATE, timestampMs = 0): PcmChunk {
  return { samples: new Int16Array(Math.round((sampleRate * ms) / 1000)), sampleRate, timestampMs }
}

/** `ms` of a loud square-ish wave, standing in for speech. */
export function speechChunk(ms: number, sampleRate = TEST_SAMPLE_RATE, timestampMs = 0, amplitude = SPEECH_AMPLITUDE): PcmChunk {
  const samples = new Int16Array(Math.round((sampleRate * ms) / 1000))
  for (let i = 0; i < samples.length; i++) samples[i] = Math.floor(i / 20) % 2 === 0 ? amplitude : -amplitude
  return { samples, sampleRate, timestampMs }
}

/** A sine wave, useful to check resampling. */
export function sineChunk(ms: number, frequencyHz: number, sampleRate: number, amplitude = 10000): PcmChunk {
  const samples = new Int16Array(Math.round((sampleRate * ms) / 1000))
  for (let i = 0; i < samples.length; i++) samples[i] = Math.round(amplitude * Math.sin((2 * Math.PI * frequencyHz * i) / sampleRate))
  return { samples, sampleRate, timestampMs: 0 }
}
