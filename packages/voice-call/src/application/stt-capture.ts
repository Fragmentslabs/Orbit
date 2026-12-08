import type { PcmChunk } from '../domain/audio'
import type { SpeechToText, SttOptions, SttSession } from '../ports/stt'
import type { CallContext } from './call-context'
import type { InputPipeline } from './input-pipeline'

/** Audio before the VAD fired that is given to the recogniser, so the first syllable survives. */
export const PRE_ROLL_MS = 300

/**
 * One recognition session as the call uses it: audio pushed before the engine finished opening is
 * queued, the latest partial is remembered, and `finish` is safe to call many times.
 */
export class SttCapture {
  private session: SttSession | null = null
  private readonly pending: PcmChunk[] = []
  private partialText = ''
  private ended = false
  private cancelled = false
  private finishing: Promise<string> | null = null
  private readonly opening: Promise<void>

  constructor(
    stt: SpeechToText,
    options: SttOptions,
    private readonly hooks: { onPartial(text: string): void; onOpenFailed(cause: unknown): void },
  ) {
    this.opening = stt.open(options).then(
      (session) => {
        if (this.cancelled) {
          session.cancel()
          return
        }
        this.session = session
        session.onPartial((text) => {
          if (this.cancelled) return
          this.partialText = text
          this.hooks.onPartial(text)
        })
        for (const chunk of this.pending.splice(0)) session.push(chunk)
      },
      (cause: unknown) => {
        if (!this.cancelled) this.hooks.onOpenFailed(cause)
      },
    )
  }

  /** Latest live text (empty when the engine gives no partials). */
  get partial(): string {
    return this.partialText
  }

  push(chunk: PcmChunk): void {
    if (this.ended) return
    if (this.session) this.session.push(chunk)
    else this.pending.push(chunk)
  }

  /** Ends the utterance and returns its final text. */
  finish(): Promise<string> {
    this.finishing ??= this.doFinish()
    return this.finishing
  }

  cancel(): void {
    this.ended = true
    this.cancelled = true
    this.session?.cancel()
  }

  private async doFinish(): Promise<string> {
    this.ended = true
    await this.opening
    if (this.cancelled || !this.session) return this.partialText
    try {
      const result = await this.session.finish()
      return result.text.trim()
    } catch {
      return this.partialText
    }
  }
}

/** Opens a recogniser session seeded with the pre-roll audio (which includes the current chunk). */
export function openCapture(ctx: CallContext, input: InputPipeline, onPartial: (text: string) => void): SttCapture {
  const capture = new SttCapture(
    ctx.ports.stt,
    { language: ctx.config.language, vocabulary: ctx.config.vocabulary },
    {
      onPartial,
      onOpenFailed: (cause) =>
        ctx.fail({ code: 'stt-unavailable', message: 'The speech recogniser could not be opened', fatal: true, cause }),
    },
  )
  const preRoll = input.recent(PRE_ROLL_MS)
  if (preRoll) capture.push(preRoll)
  return capture
}
