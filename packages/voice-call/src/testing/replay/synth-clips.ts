import type { ClipEntry } from './manifest'
import type { LoadedClip } from './run-clip'
import { synthesizeSpeech, synthText, type SynthPart } from './synth'

interface SynthSpec {
  readonly id: string
  readonly parts: readonly SynthPart[]
  readonly entry: Omit<ClipEntry, 'id' | 'file' | 'text' | 'language'>
}

const speech = (speechMs: number, text: string): SynthPart => ({ speechMs, text })
const pause = (pauseMs: number): SynthPart => ({ pauseMs })

/** The deterministic clips of the built-in battery: no human recording needed. */
const SPECS: readonly SynthSpec[] = [
  { id: 'synth-short', parts: [speech(700, 'oi orbit')], entry: { expectedTurns: 1, tags: ['short'] } },
  {
    id: 'synth-breath-450',
    parts: [speech(1100, 'quero saber o preço'), pause(450), speech(900, 'do plano mensal')],
    entry: { expectedTurns: 1, tags: ['breath-pause'] },
  },
  {
    id: 'synth-breath-900',
    parts: [speech(1100, 'quero saber o preço'), pause(900), speech(900, 'do plano mensal')],
    entry: { expectedTurns: 1, tags: ['breath-pause'] },
  },
  {
    id: 'synth-long-pause-2000',
    parts: [speech(1000, 'abre o projeto'), pause(2000), speech(1000, 'e roda os testes')],
    entry: { expectedTurns: 2, tags: [] },
  },
  {
    id: 'synth-cough',
    parts: [speech(150, '')],
    entry: { expectedTurns: 0, tags: ['backchannel', 'short'], agentReplyMs: 6000, interruptsAtMs: 1000 },
  },
  {
    id: 'synth-aham',
    parts: [speech(450, 'aham')],
    entry: { expectedTurns: 0, tags: ['backchannel', 'short'], agentReplyMs: 6000, interruptsAtMs: 1000 },
  },
  {
    id: 'synth-interrupt',
    parts: [speech(1500, 'espera um momento por favor')],
    entry: { expectedTurns: 1, tags: ['interruption'], agentReplyMs: 6000, interruptsAtMs: 1000 },
  },
]

export function syntheticClips(): LoadedClip[] {
  return SPECS.map((spec, index) => {
    const { samples, sampleRate } = synthesizeSpeech(spec.parts, { seed: index + 1 })
    const entry: ClipEntry = { ...spec.entry, id: spec.id, file: `${spec.id}.wav`, text: synthText(spec.parts), language: 'pt' }
    return { entry, samples, sampleRate }
  })
}
