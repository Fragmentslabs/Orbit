import type { PcmChunk } from '../domain/audio'
import type { UserTurn } from '../domain/turn'
import type { TimerHandle } from '../ports/clock'
import type { CallContext } from './call-context'
import { EndOfTurnDecider } from './end-of-turn'
import type { InputPipeline } from './input-pipeline'
import type { SpeechHandover } from './speech-handover'
import { openCapture, type SttCapture } from './stt-capture'
import { joinText } from './text-utils'

/** How much recent audio the turn detector gets as `audioTail`. */
const RECENT_AUDIO_MS = 8000

export interface CommittedTurn {
  readonly turn: UserTurn
  /** Clock time of the commit. */
  readonly atMs: number
}

/**
 * Collects what the person says into one turn. One recognition session stays open across short
 * pauses, so a breath does not split a sentence; the turn is committed when the silence is long
 * enough (see `EndOfTurnDecider`). A committed turn can be reopened (merge window).
 */
export class TurnManager {
  private capture: SttCapture | null = null
  private open = false
  private finalizing = false
  private carried = ''
  private fragments = 0
  private startedAtMs = 0
  private silenceStartedAt = 0
  private timer: TimerHandle | null = null
  private token = 0
  private epoch = 0
  private last: CommittedTurn | null = null
  private readonly decider: EndOfTurnDecider

  constructor(
    private readonly ctx: CallContext,
    private readonly input: InputPipeline,
    private readonly onTurn: (turn: UserTurn) => void,
  ) {
    this.decider = new EndOfTurnDecider(ctx.config.endpointing, ctx.clock, ctx.ports.turnDetector, ctx.config.language)
  }

  /** A turn is being collected or its final transcript is being awaited. */
  get engaged(): boolean {
    return this.open || this.finalizing
  }

  get lastCommit(): CommittedTurn | null {
    return this.last
  }

  forgetLastCommit(): void {
    this.last = null
  }

  feed(chunk: PcmChunk): void {
    this.capture?.push(chunk)
  }

  onSpeechStart(): void {
    this.clearTimer()
    this.token++
    if (!this.open) {
      this.open = true
      this.fragments++
      if (this.fragments === 1) this.startedAtMs = this.ctx.callTimeMs()
      this.capture = openCapture(this.ctx, this.input, (text) => this.emitPartial(text))
    }
    this.ctx.setPhase('hearing')
  }

  onSpeechEnd(): void {
    if (!this.open) return
    this.silenceStartedAt = this.ctx.clock.now()
    this.schedule(this.ctx.config.endpointing.minSilenceMs)
  }

  /** New speech arrived right after a commit: take the committed turn back and continue it. */
  reopenLast(): void {
    const last = this.last
    if (!last || this.engaged) return
    this.carried = last.turn.text
    this.fragments = last.turn.fragments
    this.startedAtMs = last.turn.startedAtMs
    this.last = null
  }

  /** Continues the person's speech that was recognised while the agent was talking. */
  adopt(handover: SpeechHandover): void {
    this.clearTimer()
    this.token++
    this.open = true
    this.fragments++
    if (this.fragments === 1) this.startedAtMs = this.ctx.callTimeMs()
    this.capture = handover.capture
    this.carried = joinText(this.carried, handover.text)
    this.ctx.setPhase('hearing')
    if (!handover.speechActive) {
      this.silenceStartedAt = handover.silenceStartedAt
      const elapsed = this.ctx.clock.now() - handover.silenceStartedAt
      this.schedule(Math.max(0, this.ctx.config.endpointing.minSilenceMs - elapsed))
    }
  }

  /** Drops everything in progress (hang-up, fatal error). */
  cancel(): void {
    this.epoch++
    this.token++
    this.clearTimer()
    this.capture?.cancel()
    this.capture = null
    this.open = false
    this.finalizing = false
    this.resetTurn()
  }

  private emitPartial(text: string): void {
    this.ctx.emit({ type: 'partial-transcript', text: joinText(this.carried, text) })
  }

  private schedule(delayMs: number): void {
    this.clearTimer()
    const token = ++this.token
    this.timer = this.ctx.clock.setTimeout(() => void this.evaluate(token), delayMs)
  }

  private clearTimer(): void {
    if (this.timer !== null) this.ctx.clock.clearTimeout(this.timer)
    this.timer = null
  }

  private async evaluate(token: number): Promise<void> {
    if (token !== this.token || !this.open) return
    const decision = await this.decider.decide({
      silenceMs: this.ctx.clock.now() - this.silenceStartedAt,
      transcript: joinText(this.carried, this.capture?.partial ?? ''),
      audioTail: this.input.recent(RECENT_AUDIO_MS),
    })
    if (token !== this.token || !this.open) return
    if (decision.commit) await this.commit()
    else this.schedule(decision.recheckInMs)
  }

  private async commit(): Promise<void> {
    const epoch = this.epoch
    const capture = this.capture
    const committedAt = this.ctx.clock.now()
    this.token++
    this.clearTimer()
    this.capture = null
    this.open = false
    this.finalizing = true
    this.ctx.latency.mark('commit')
    this.ctx.setPhase('thinking')

    const finalText = capture ? await capture.finish() : ''
    if (epoch !== this.epoch) return
    this.finalizing = false
    this.ctx.latency.mark('finalTranscript')

    if (this.open) {
      // The person started talking again while the transcript was being finalised: keep going.
      this.carried = joinText(this.carried, finalText)
      return
    }
    const text = joinText(this.carried, finalText)
    if (!text) {
      this.resetTurn()
      if (this.ctx.getPhase() === 'thinking') this.ctx.setPhase('listening')
      return
    }
    const turn: UserTurn = {
      id: this.ctx.nextId(),
      text,
      startedAtMs: this.startedAtMs,
      endedAtMs: this.ctx.callTimeMs(),
      fragments: this.fragments,
    }
    this.resetTurn()
    this.last = { turn, atMs: committedAt }
    this.ctx.emit({ type: 'turn-committed', turn })
    this.onTurn(turn)
  }

  private resetTurn(): void {
    this.carried = ''
    this.fragments = 0
    this.startedAtMs = 0
  }
}
