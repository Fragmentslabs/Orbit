import { DEFAULT_VOICE_DELIVERY, detectVoiceDelivery, isVoiceContinue } from '@orbit/shared/voice-call'
import type { PcmChunk } from '../domain/audio'
import type { CallError } from '../domain/errors'
import type { CallEvent } from '../domain/events'
import type { CallPhase } from '../domain/phase'
import type { UserTurn } from '../domain/turn'
import { systemClock, type Clock } from '../ports/clock'
import type { Unsubscribe } from '../ports/stt'
import { AnswerRun, type AnswerOptions, type AnswerOutcome } from './answer-run'
import type { CallContext } from './call-context'
import { resolveCallConfig, type CallConfig } from './config'
import { CallEventEmitter } from './event-emitter'
import { InputPipeline } from './input-pipeline'
import { InterruptionPolicy } from './interruption-policy'
import { LatencyTracker } from './latency-metrics'
import type { CallPorts, CallSession, CreateCallSession } from './session'
import type { SpeechHandover } from './speech-handover'
import { TurnManager } from './turn-manager'

/** After this many agent failures in a row the call gives up. */
export const MAX_CONSECUTIVE_AGENT_FAILURES = 3

class CallSessionImpl implements CallSession {
  private currentPhase: CallPhase = 'idle'
  private readonly emitter = new CallEventEmitter()
  private readonly clock: Clock
  private readonly config: CallConfig
  private readonly ctx: CallContext
  private readonly input: InputPipeline
  private readonly turns: TurnManager
  private readonly interruption: InterruptionPolicy
  private answer: AnswerRun | null = null
  private speechActive = false
  private startedAt = 0
  private turnCounter = 0
  private agentFailures = 0
  private ended = false
  /** Notes for the agent waiting for a quiet line (see `announce`). */
  private readonly announcements: string[] = []
  /** What the voice did not say of the last answer, kept for "continue" / "read the rest". */
  private held = ''

  constructor(
    private readonly ports: CallPorts,
    overrides?: Partial<CallConfig>,
  ) {
    this.config = resolveCallConfig(overrides)
    this.clock = ports.clock ?? systemClock
    this.input = new InputPipeline(ports.vad.sampleRate, ports.stt.sampleRate)
    this.ctx = {
      ports,
      config: this.config,
      clock: this.clock,
      latency: new LatencyTracker(this.clock),
      emit: (event: CallEvent) => this.emitter.emit(event),
      callTimeMs: () => this.clock.now() - this.startedAt,
      getPhase: () => this.currentPhase,
      setPhase: (phase) => this.setPhase(phase),
      fail: (error) => this.fail(error),
      nextId: ports.idGenerator ?? (() => `turn-${++this.turnCounter}`),
    }
    this.turns = new TurnManager(this.ctx, this.input, (turn) => this.startAnswer(turn))
    this.interruption = new InterruptionPolicy(this.ctx, this.input, (handover) => this.interruptBySpeech(handover))
  }

  get phase(): CallPhase {
    return this.currentPhase
  }

  subscribe(listener: (event: CallEvent) => void): Unsubscribe {
    return this.emitter.subscribe(listener)
  }

  async start(): Promise<void> {
    if (this.currentPhase !== 'idle') return
    this.startedAt = this.clock.now()
    this.setPhase('listening')
  }

  pushAudio(chunk: PcmChunk): void {
    if (this.currentPhase === 'idle' || this.ended) return
    const { vad, stt } = this.input.process(chunk)
    const isSpeech = this.ports.vad.analyze(vad).isSpeech
    this.turns.feed(stt)
    this.interruption.feed(stt)
    if (isSpeech) this.ctx.latency.mark('lastSpeech')

    if (isSpeech && !this.speechActive) {
      this.speechActive = true
      this.ctx.emit({ type: 'speech-started', atMs: this.ctx.callTimeMs() })
      this.routeSpeechStart()
    } else if (isSpeech) {
      this.interruption.onSpeechFrame()
    } else if (this.speechActive) {
      this.speechActive = false
      this.ctx.emit({ type: 'speech-ended', atMs: this.ctx.callTimeMs() })
      if (this.turns.engaged) this.turns.onSpeechEnd()
      else this.interruption.onSpeechEnd()
    }
  }

  interrupt(): void {
    const answer = this.answer
    if (!answer || this.ended) return
    const pending = this.interruption.release()
    this.cutAnswer(answer)
    if (pending) this.turns.adopt(pending)
    else if (this.speechActive) this.turns.onSpeechStart()
    else this.setPhase('listening')
  }

  async hangUp(): Promise<void> {
    if (this.ended) return
    await this.shutdown()
  }

  announce(note: string): boolean {
    if (this.ended || this.currentPhase === 'idle' || !note.trim()) return false
    this.announcements.push(note)
    this.runAnnouncement()
    return true
  }

  speak(text: string): boolean {
    const spoken = text.trim()
    if (this.ended || this.currentPhase === 'idle' || !spoken) return false
    // Never over the person's speech or the agent's own answer: same quiet line as `announce`.
    if (this.currentPhase !== 'listening' || this.answer || this.turns.engaged || this.speechActive) return false
    if (spoken === this.held) this.setHeld('')
    this.setPhase('thinking')
    const now = this.ctx.callTimeMs()
    this.runAnswer({ id: this.ctx.nextId(), text: '', startedAtMs: now, endedAtMs: now, fragments: 0, origin: 'system' }, { speak: spoken })
    return true
  }

  /** Starts the oldest waiting announcement, if the line is quiet. */
  private runAnnouncement(): void {
    if (this.ended || this.currentPhase !== 'listening' || this.answer || this.turns.engaged || this.speechActive) return
    const note = this.announcements.shift()
    if (note === undefined) return
    const now = this.ctx.callTimeMs()
    this.setPhase('thinking')
    // No `turn-committed`: that event shows what the person said, and they said nothing.
    this.startAnswer({ id: this.ctx.nextId(), text: note, startedAtMs: now, endedAtMs: now, fragments: 0, origin: 'system' })
  }

  // --- speech routing -------------------------------------------------------------------

  private routeSpeechStart(): void {
    if (this.turns.engaged || this.currentPhase === 'listening' || this.currentPhase === 'hearing') {
      this.turns.onSpeechStart()
      return
    }
    if (this.currentPhase === 'thinking' && this.withinMergeWindow()) {
      this.answer?.cancel()
      this.answer = null
      this.turns.reopenLast()
      this.turns.onSpeechStart()
      return
    }
    if (this.config.interruption.enabled && (this.currentPhase === 'speaking' || this.currentPhase === 'thinking')) {
      this.interruption.begin()
    }
  }

  private withinMergeWindow(): boolean {
    const last = this.turns.lastCommit
    return last !== null && this.clock.now() - last.atMs <= this.config.endpointing.mergeWindowMs
  }

  // --- answers --------------------------------------------------------------------------

  private startAnswer(turn: UserTurn): void {
    // "continua" / "lê o resto": reads the rest of the last answer, with no new agent turn.
    if (turn.origin !== 'system' && this.held && isVoiceContinue(turn.text)) {
      const rest = this.held
      this.setHeld('')
      this.runAnswer(turn, { speak: rest })
      return
    }
    const delivery = turn.origin === 'system' ? DEFAULT_VOICE_DELIVERY : (detectVoiceDelivery(turn.text) ?? DEFAULT_VOICE_DELIVERY)
    this.setHeld('')
    this.runAnswer(turn, { delivery })
  }

  private runAnswer(turn: UserTurn, options: AnswerOptions): void {
    const answer = new AnswerRun(this.ctx, turn, {
      onFailure: (cause) => this.onAgentFailure(cause),
      onEnd: (outcome) => this.onAnswerEnd(answer, outcome),
    }, options)
    this.answer = answer
    answer.start()
  }

  /** Keeps what the voice did not say of the last answer; emits only when it changes. */
  private setHeld(text: string): void {
    const next = text.trim()
    if (next === this.held) return
    this.held = next
    this.ctx.emit({ type: 'held-text', text: next })
  }

  private onAgentFailure(cause: unknown): void {
    this.agentFailures++
    this.fail({
      code: 'agent-failed',
      message: 'The agent failed while answering',
      fatal: this.agentFailures >= MAX_CONSECUTIVE_AGENT_FAILURES,
      cause,
    })
  }

  private onAnswerEnd(answer: AnswerRun, outcome: AnswerOutcome): void {
    if (this.answer !== answer) return
    this.answer = null
    if (outcome === 'finished') {
      this.agentFailures = 0
      this.setHeld(answer.heldText())
    }
    if (this.currentPhase === 'speaking') {
      this.ctx.emit({ type: 'speaking-ended', atMs: this.ctx.callTimeMs(), reason: 'finished' })
    }
    if (this.currentPhase === 'speaking' || this.currentPhase === 'thinking') this.setPhase('listening')
  }

  /** Cuts the answer: remembers what was heard, silences everything and tells the agent. */
  private cutAnswer(answer: AnswerRun): void {
    const spoken = answer.spokenText()
    const wasSpeaking = this.currentPhase === 'speaking'
    answer.cancel()
    this.answer = null
    this.turns.forgetLastCommit()
    this.ctx.emit({ type: 'interrupted', spokenText: spoken })
    if (wasSpeaking) this.ctx.emit({ type: 'speaking-ended', atMs: this.ctx.callTimeMs(), reason: 'interrupted' })
    this.tellAgent(spoken)
  }

  private interruptBySpeech(handover: SpeechHandover): void {
    const answer = this.answer
    if (!answer) {
      this.turns.adopt(handover)
      return
    }
    this.cutAnswer(answer)
    this.turns.adopt(handover)
  }

  private tellAgent(spokenText: string): void {
    this.ports.agent.commitSpoken(spokenText).catch((cause: unknown) => {
      this.ctx.emit({ type: 'error', error: { code: 'agent-failed', message: 'commitSpoken failed', fatal: false, cause } })
    })
  }

  // --- phase and failure ----------------------------------------------------------------

  private setPhase(phase: CallPhase): void {
    const previous = this.currentPhase
    if (previous === phase || (previous === 'ended' && phase !== 'ended')) return
    this.currentPhase = phase
    this.ctx.emit({ type: 'phase-changed', phase, previous })
    if (phase === 'listening') {
      this.pickUpSpeechInProgress()
      this.runAnnouncement()
    }
  }

  /** The agent is done and the person may already be talking: that speech starts the next turn. */
  private pickUpSpeechInProgress(): void {
    const pending = this.interruption.release()
    if (pending) this.turns.adopt(pending)
    else if (this.speechActive && !this.turns.engaged) this.turns.onSpeechStart()
  }

  private fail(error: CallError): void {
    this.ctx.emit({ type: 'error', error })
    if (error.fatal) void this.shutdown()
  }

  private async shutdown(): Promise<void> {
    if (this.ended) return
    this.ended = true
    const answer = this.answer
    const wasSpeaking = this.currentPhase === 'speaking'
    const spoken = answer && wasSpeaking ? answer.spokenText() : ''
    this.answer = null
    this.turns.cancel()
    this.interruption.cancel()
    answer?.cancel()
    this.ports.sink.flush()
    if (wasSpeaking) this.ctx.emit({ type: 'speaking-ended', atMs: this.ctx.callTimeMs(), reason: 'hung-up' })
    this.setPhase('ended')
    if (wasSpeaking) {
      try {
        await this.ports.agent.commitSpoken(spoken)
      } catch {
        // The call is over; a failure to record what was heard changes nothing for the person.
      }
    }
  }
}

export const createCallSession: CreateCallSession = (ports, config) => new CallSessionImpl(ports, config)
