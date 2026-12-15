import { DEFAULT_VOICE_DELIVERY, type VoiceDelivery } from '@orbit/shared/voice-call'
import type { UserTurn } from '../domain/turn'
import type { CallContext } from './call-context'
import { SpeechQueue } from './speech-queue'

export type AnswerOutcome = 'finished' | 'failed'

export interface AnswerHooks {
  /** The agent failed; the session decides whether that is fatal. */
  onFailure(cause: unknown): void
  /** The answer is over (spoken or not) and was not cancelled. */
  onEnd(outcome: AnswerOutcome): void
}

export interface AnswerOptions {
  /** How much of the written answer the voice reads (default: the digest). */
  readonly delivery?: VoiceDelivery
  /** Text already written to read aloud with no agent turn (the rest of a cut answer). */
  readonly speak?: string
}

/**
 * One answer to one turn: runs the agent, feeds its text to the voice, reports the phase changes
 * and the latency of the answer. `cancel` stops everything and silences the sink.
 */
export class AnswerRun {
  private readonly abort = new AbortController()
  private readonly queue: SpeechQueue
  private readonly stopListening: () => void
  private cancelled = false
  private audible = false
  private latencyReported = false

  constructor(
    private readonly ctx: CallContext,
    private readonly turn: UserTurn,
    private readonly hooks: AnswerHooks,
    private readonly options: AnswerOptions = {},
  ) {
    const delivery = options.speak !== undefined ? 'all' : (options.delivery ?? DEFAULT_VOICE_DELIVERY)
    this.queue = new SpeechQueue(ctx, ctx.ports.sink.playedMs(), delivery)
    this.stopListening = ctx.ports.sink.onPlaybackStarted(() => this.onPlaybackStarted())
  }

  /** What the voice did NOT say of this answer, kept for "continue" / "read the rest". */
  heldText(): string {
    return this.queue.heldText()
  }

  /** Whether any of the answer has started playing. */
  get hasStartedSpeaking(): boolean {
    return this.audible
  }

  /** What the person heard so far. Call before `cancel`, which flushes the sink. */
  spokenText(): string {
    return this.queue.heardText(this.ctx.ports.sink.playedMs())
  }

  start(): void {
    this.ctx.latency.startAnswer()
    void this.run()
  }

  /** Aborts the agent and the voice and silences the sink. Safe to call twice. */
  cancel(): void {
    if (this.cancelled) return
    this.cancelled = true
    this.abort.abort()
    this.stopListening()
    this.queue.cancel()
    this.ctx.ports.sink.flush()
  }

  private async run(): Promise<void> {
    let accumulated = ''
    let doneText: string | null = null
    let failure: unknown = null
    if (this.options.speak !== undefined) {
      // Already-written text (the rest of an answer the voice cut): read it, no agent turn,
      // no chat events — the text is on screen already.
      this.queue.pushText(this.options.speak)
    } else {
      try {
        const request = { text: this.turn.text, language: this.ctx.config.language, origin: this.turn.origin ?? 'person', signal: this.abort.signal }
        for await (const event of this.ctx.ports.agent.ask(request)) {
          if (this.cancelled) return
          if (event.type === 'text-delta') {
            this.ctx.latency.markOnce('agentFirstText')
            accumulated += event.text
            this.ctx.emit({ type: 'agent-text', text: event.text })
            this.queue.pushText(event.text)
          } else if (event.type === 'tool-started') {
            this.queue.toolStarted()
          } else if (event.type === 'tool-finished') {
            this.queue.toolFinished()
          } else {
            doneText = event.text
            break
          }
        }
      } catch (cause) {
        if (this.cancelled) return
        failure = cause
      }
    }
    if (this.cancelled) return

    if (failure !== null) {
      this.hooks.onFailure(failure)
      if (this.cancelled || this.ctx.getPhase() === 'ended') return
    } else if (this.options.speak === undefined) {
      this.ctx.emit({ type: 'agent-finished', text: doneText ?? accumulated })
    }
    const outcome = await this.queue.finish()
    if (this.cancelled || outcome === 'cancelled') return
    this.reportLatency()
    this.stopListening()
    this.hooks.onEnd(failure !== null ? 'failed' : 'finished')
  }

  private onPlaybackStarted(): void {
    if (this.cancelled || this.audible) return
    this.audible = true
    this.ctx.latency.markOnce('firstAudio')
    this.reportLatency()
    if (this.ctx.getPhase() === 'thinking') {
      this.ctx.setPhase('speaking')
      this.ctx.emit({ type: 'speaking-started', atMs: this.ctx.callTimeMs() })
    }
  }

  private reportLatency(): void {
    if (this.latencyReported) return
    this.latencyReported = true
    this.ctx.emit({ type: 'latency', metrics: this.ctx.latency.report(this.turn.id) })
  }
}
