import { createCallSession } from '../../application/call-session'
import { resolveCallConfig, type CallConfig, type CallConfigOverrides } from '../../application/config'
import type { CallEvent } from '../../domain/events'
import type { Clock } from '../../ports/clock'
import type { SpeechToText } from '../../ports/stt'
import type { TurnDetector } from '../../ports/turn-detector'
import type { VoiceActivityDetector } from '../../ports/vad'
import { FakeAgent } from '../fake-agent'
import { FakeClock } from '../fake-clock'
import { FakeSink } from '../fake-sink'
import { FakeTts } from '../fake-tts'
import { scenarioOf, type ClipEntry } from './manifest'
import { WordTimeline } from './oracle-stt'
import { ReplaySource } from './replay-source'
import { findSpeechSegments, type Span } from './speech-segments'
import { synthesizeSpeech } from './synth'
import { buildWordTimeline } from './word-timeline'

export interface LoadedClip {
  readonly entry: ClipEntry
  readonly samples: Int16Array
  readonly sampleRate: number
}

export interface SttFactoryContext {
  readonly timeline: WordTimeline
  readonly clock: Clock
}

export interface ReplayDeps {
  readonly createStt: (context: SttFactoryContext) => SpeechToText
  readonly createVad: () => VoiceActivityDetector
  readonly turnDetector?: TurnDetector
  readonly config?: CallConfigOverrides
  /** Scripted agent: time before its first word. A real agent is never instant. */
  readonly agentDelayMs?: number
  /** Awaited after every audio frame (lets real engines run during the replay). */
  readonly afterFrame?: () => Promise<void>
}

export interface ClipRun {
  readonly events: readonly CallEvent[]
  readonly config: CallConfig
  readonly scenario: ReturnType<typeof scenarioOf>
  /** Call-clock time the clip starts and where its speech ends. */
  readonly clipStartMs: number
  readonly clipSpeechEndMs: number
  readonly speechSegments: readonly Span[]
  /** Interruption/backchannel scenarios: the scripted agent never started talking. */
  readonly agentNeverSpoke: boolean
  /** The first committed turn belongs to the scripted primer, not to the clip. */
  readonly hasPrimer: boolean
}

const LEAD_MS = 400
const PRIMER_MS = 700
const SENTENCE_MS = 500

function replyText(replyMs: number): string {
  return Array.from({ length: Math.max(1, Math.ceil(replyMs / SENTENCE_MS)) }, () => 'Esta é uma frase da resposta.').join(' ')
}

/** Plays one clip through a fresh call on a virtual clock and returns what the call did. */
export async function runClip(clip: LoadedClip, deps: ReplayDeps): Promise<ClipRun> {
  const { entry } = clip
  const scenario = scenarioOf(entry)
  const config = resolveCallConfig(deps.config)
  const clock = new FakeClock()
  const timeline = new WordTimeline()
  const agent = new FakeAgent(clock)
  const sink = new FakeSink(clock)
  const session = createCallSession(
    { stt: deps.createStt({ timeline, clock }), tts: new FakeTts(clock), agent, vad: deps.createVad(), sink, clock, turnDetector: deps.turnDetector },
    config,
  )
  const events: CallEvent[] = []
  session.subscribe((event) => events.push(event))
  await session.start()
  const source = new ReplaySource(session, clock, { afterFrame: deps.afterFrame })
  const think = deps.agentDelayMs ?? 800
  const hasPrimer = scenario !== 'turn'
  let agentNeverSpoke = false

  await source.silence(LEAD_MS)
  if (hasPrimer) {
    const replyMs = entry.agentReplyMs ?? 6000
    agent.enqueue({ wait: think }, { delta: replyText(replyMs) })
    const primerStart = source.nowMs
    timeline.add(buildWordTimeline('primeira pergunta', [{ startMs: 0, endMs: PRIMER_MS }], primerStart))
    const primer = synthesizeSpeech([{ speechMs: PRIMER_MS, text: '' }], { edgeMs: 0, seed: 99 })
    await source.play(primer.samples, primer.sampleRate)
    for (let waited = 0; session.phase !== 'speaking' && waited < think + config.endpointing.maxSilenceMs + 3000; waited += 20) {
      await source.silence(20)
    }
    agentNeverSpoke = session.phase !== 'speaking'
    await source.silence(entry.interruptsAtMs ?? 1000)
  } else {
    agent.enqueue({ wait: think }, { delta: 'Certo, entendi.' })
  }

  const clipStartMs = source.nowMs
  const speechSegments = findSpeechSegments(clip.samples, clip.sampleRate)
  timeline.add(buildWordTimeline(entry.text, speechSegments, clipStartMs, (clip.samples.length / clip.sampleRate) * 1000))
  const lastSegment = speechSegments[speechSegments.length - 1]
  await source.play(clip.samples, clip.sampleRate)
  await source.silence(config.endpointing.maxSilenceMs + config.endpointing.mergeWindowMs + think + 1500)
  await session.hangUp()
  return {
    events,
    config,
    scenario,
    clipStartMs,
    clipSpeechEndMs: clipStartMs + (lastSegment?.endMs ?? 0),
    speechSegments,
    agentNeverSpoke,
    hasPrimer,
  }
}

