import { createCallSession } from '../application/call-session'
import type { CallConfig } from '../application/config'
import type { CallPorts, CallSession } from '../application/session'
import type { CallEvent } from '../domain/events'
import type { CallPhase } from '../domain/phase'
import type { TurnDetector } from '../ports/turn-detector'
import { CallDriver } from './call-driver'
import { FakeAgent } from './fake-agent'
import { FakeClock } from './fake-clock'
import { FakeSink } from './fake-sink'
import { FakeStt, type FakeSttOptions } from './fake-stt'
import { FakeTts, type FakeTtsOptions } from './fake-tts'
import { FakeVad } from './fake-vad'

export interface TestCallOptions {
  readonly config?: Partial<CallConfig>
  readonly stt?: FakeSttOptions
  readonly tts?: FakeTtsOptions
  readonly vadSampleRate?: number
  readonly turnDetector?: TurnDetector
  readonly toSpeech?: CallPorts['toSpeech']
}

/** A call wired to fakes and a fake clock, with its events recorded. */
export interface TestCall {
  readonly session: CallSession
  readonly clock: FakeClock
  readonly stt: FakeStt
  readonly tts: FakeTts
  readonly agent: FakeAgent
  readonly vad: FakeVad
  readonly sink: FakeSink
  readonly driver: CallDriver
  readonly events: CallEvent[]
  /** The phases the call went through, in order. */
  phases(): CallPhase[]
  eventsOfType<T extends CallEvent['type']>(type: T): Extract<CallEvent, { type: T }>[]
}

export async function createTestCall(options: TestCallOptions = {}): Promise<TestCall> {
  const clock = new FakeClock()
  const stt = new FakeStt(options.stt)
  const tts = new FakeTts(clock, options.tts)
  const agent = new FakeAgent(clock)
  const vad = new FakeVad({ sampleRate: options.vadSampleRate })
  const sink = new FakeSink(clock)
  const session = createCallSession(
    { stt, tts, agent, vad, sink, clock, turnDetector: options.turnDetector, toSpeech: options.toSpeech },
    options.config,
  )
  const events: CallEvent[] = []
  session.subscribe((event) => events.push(event))
  await session.start()
  return {
    session,
    clock,
    stt,
    tts,
    agent,
    vad,
    sink,
    driver: new CallDriver(session, clock),
    events,
    phases: () => events.flatMap((e) => (e.type === 'phase-changed' ? [e.phase] : [])),
    eventsOfType: <T extends CallEvent['type']>(type: T) =>
      events.filter((e): e is Extract<CallEvent, { type: T }> => e.type === type),
  }
}
