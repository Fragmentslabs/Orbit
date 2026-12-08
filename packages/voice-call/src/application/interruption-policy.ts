import type { PcmChunk } from '../domain/audio'
import type { CallContext } from './call-context'
import type { InputPipeline } from './input-pipeline'
import type { SpeechHandover } from './speech-handover'
import { openCapture, type SttCapture } from './stt-capture'
import { countWords } from './text-utils'

/**
 * Decides whether speech heard while the agent talks (or works) is an interruption. It must last
 * `minSpeechMs` and, when `minWords > 0`, the words recognised in parallel must reach `minWords`:
 * a cough or an "uh-huh" does not cut the agent. Once it triggers, the recognition session that
 * heard the speech is handed over, so the first words of the new turn are kept.
 */
export class InterruptionPolicy {
  private capture: SttCapture | null = null
  private startedAt = 0
  private speechActive = false
  private silenceStartedAt = 0
  private epoch = 0

  constructor(
    private readonly ctx: CallContext,
    private readonly input: InputPipeline,
    private readonly onTrigger: (handover: SpeechHandover) => void,
  ) {}

  get active(): boolean {
    return this.capture !== null
  }

  /** Speech started while the agent was talking: start listening to it in parallel. */
  begin(): void {
    this.epoch++
    this.speechActive = true
    this.startedAt = this.ctx.clock.now()
    this.capture = openCapture(this.ctx, this.input, (text) => {
      this.ctx.emit({ type: 'partial-transcript', text })
      this.check()
    })
  }

  feed(chunk: PcmChunk): void {
    this.capture?.push(chunk)
  }

  /** Called on every speech frame while a candidate is open. */
  onSpeechFrame(): void {
    this.check()
  }

  onSpeechEnd(): void {
    const capture = this.capture
    if (!capture || !this.speechActive) return
    this.speechActive = false
    this.silenceStartedAt = this.ctx.clock.now()
    const { minSpeechMs, minWords } = this.ctx.config.interruption
    if (this.silenceStartedAt - this.startedAt < minSpeechMs) {
      this.cancel()
      return
    }
    if (minWords <= 0) {
      this.trigger('')
      return
    }
    const epoch = this.epoch
    void capture.finish().then((text) => {
      if (epoch !== this.epoch || this.capture !== capture) return
      if (countWords(text) >= minWords) this.trigger(text)
      else this.cancel()
    })
  }

  /** The agent stopped on its own: whatever the person is saying becomes a normal turn. */
  release(): SpeechHandover | null {
    const capture = this.capture
    if (!capture) return null
    this.epoch++
    this.capture = null
    return { capture, text: '', speechActive: this.speechActive, silenceStartedAt: this.silenceStartedAt }
  }

  cancel(): void {
    this.epoch++
    this.capture?.cancel()
    this.capture = null
    this.speechActive = false
  }

  private check(): void {
    const capture = this.capture
    if (!capture || !this.speechActive) return
    const { minSpeechMs, minWords } = this.ctx.config.interruption
    if (this.ctx.clock.now() - this.startedAt < minSpeechMs) return
    if (minWords > 0 && countWords(capture.partial) < minWords) return
    this.trigger('')
  }

  /** `finishedText` is set when the session was already finished to count the words. */
  private trigger(finishedText: string): void {
    const capture = this.capture
    if (!capture) return
    this.epoch++
    this.capture = null
    this.onTrigger({
      capture: finishedText ? null : capture,
      text: finishedText,
      speechActive: this.speechActive,
      silenceStartedAt: this.silenceStartedAt,
    })
  }
}
