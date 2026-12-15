import { DEFAULT_VOICE_DELIVERY, type VoiceDelivery } from '@orbit/shared/voice-call'
import type { PcmChunk } from '../domain/audio'
import { chunkDurationMs } from '../domain/audio'
import { prepareForSpeech } from '../speech-text'
import type { CallContext } from './call-context'
import { SentenceSplitter } from './sentence-splitter'
import { cutSpokenText } from './spoken-text'
import { SpokenDigest } from './spoken-digest'
import { VisualBlockFilter } from './visual-block-filter'

type ItemState = 'pending' | 'synthesising' | 'done' | 'failed'

interface SpeechItem {
  readonly displayText: string
  readonly spokenText: string
  readonly chunks: PcmChunk[]
  pushed: number
  durationMs: number
  state: ItemState
}

export type SpeechOutcome = 'finished' | 'cancelled'

/**
 * Turns the agent's streamed text into audio on the sink: splits it into sentences, synthesises
 * them (a few ahead of the one being forwarded) and hands the chunks to the sink in order.
 *
 * Narration policy: text between a tool starting and finishing is not spoken.
 */
export class SpeechQueue {
  private readonly splitter: SentenceSplitter
  /** What is on screen only (diagrams, code, tables) never reaches the voice. */
  private readonly visuals = new VisualBlockFilter()
  /** Of what is written, what the delivery mode lets the voice say (digest, all, screen only). */
  private readonly digest: SpokenDigest
  private readonly items: SpeechItem[] = []
  private readonly abort = new AbortController()
  private head = 0
  private toolDepth = 0
  private inputEnded = false
  private cancelled = false
  private draining = false
  private resolveOutcome: (outcome: SpeechOutcome) => void = () => undefined
  private readonly outcome = new Promise<SpeechOutcome>((resolve) => {
    this.resolveOutcome = resolve
  })

  constructor(
    private readonly ctx: CallContext,
    /** `sink.playedMs()` when this queue was created; played time is measured from there. */
    private readonly playedBaselineMs: number,
    delivery: VoiceDelivery = DEFAULT_VOICE_DELIVERY,
  ) {
    this.splitter = new SentenceSplitter(ctx.config.speech.maxChunkChars)
    this.digest = new SpokenDigest(delivery)
  }

  /** What the digest withheld: on screen only, to be read later by "continue" / "read the rest". */
  heldText(): string {
    return this.digest.heldText()
  }

  pushText(delta: string): void {
    if (this.cancelled || this.inputEnded || this.toolDepth > 0) return
    this.enqueueAll(this.splitter.push(this.digest.push(this.visuals.push(delta))))
  }

  toolStarted(): void {
    if (this.cancelled || this.inputEnded) return
    if (this.toolDepth === 0) this.enqueueAll(this.flushText())
    this.toolDepth++
  }

  toolFinished(): void {
    this.toolDepth = Math.max(0, this.toolDepth - 1)
  }

  /** The agent finished writing. Resolves once everything was played (or the queue was cancelled). */
  finish(): Promise<SpeechOutcome> {
    if (!this.cancelled && !this.inputEnded) {
      this.inputEnded = true
      if (this.toolDepth === 0) this.enqueueAll(this.flushText())
      this.pump()
    }
    return this.outcome
  }

  cancel(): void {
    if (this.cancelled) return
    this.cancelled = true
    this.abort.abort()
    this.settle('cancelled')
  }

  /** The part of the answer the person heard so far, cut at a word boundary. */
  heardText(playedMs: number): string {
    const segments = this.items
      .filter((item) => item.durationMs > 0)
      .map((item) => ({ text: item.displayText, durationMs: item.durationMs }))
    return cutSpokenText(segments, playedMs - this.playedBaselineMs)
  }

  private flushText(): readonly string[] {
    const tail = this.digest.push(this.visuals.flush()) + this.digest.flush()
    return tail ? [...this.splitter.push(tail), ...this.splitter.flush()] : this.splitter.flush()
  }

  private enqueueAll(sentences: readonly string[]): void {
    for (const sentence of sentences) this.enqueue(sentence)
    this.pump()
  }

  private enqueue(displayText: string): void {
    const toSpeech = this.ctx.ports.toSpeech ?? ((text: string, language?: string) => prepareForSpeech(text, { language, linkFallback: false }))
    const spokenText = toSpeech(displayText, this.ctx.config.language).trim()
    if (!spokenText) return
    this.items.push({ displayText, spokenText, chunks: [], pushed: 0, durationMs: 0, state: 'pending' })
    this.ctx.latency.markOnce('firstSentence')
    this.ctx.emit({ type: 'agent-sentence', displayText, spokenText })
  }

  /** Forwards ready audio in order, advances the head and starts the synthesis that is allowed. */
  private pump(): void {
    while (!this.cancelled && this.head < this.items.length) {
      const item = this.items[this.head]
      while (item.pushed < item.chunks.length) this.ctx.ports.sink.play(item.chunks[item.pushed++])
      if (item.state !== 'done' && item.state !== 'failed') break
      this.head++
    }
    const lastAllowed = this.head + this.ctx.config.speech.prefetch
    for (let i = this.head; i <= lastAllowed && i < this.items.length; i++) {
      if (this.items[i].state === 'pending') void this.synthesise(this.items[i])
    }
    if (!this.cancelled && this.inputEnded && this.head >= this.items.length) void this.drain()
  }

  private async synthesise(item: SpeechItem): Promise<void> {
    item.state = 'synthesising'
    try {
      const request = { text: item.spokenText, language: this.ctx.config.language }
      for await (const chunk of this.ctx.ports.tts.synthesize(request, this.abort.signal)) {
        if (this.cancelled) return
        item.chunks.push(chunk)
        item.durationMs += chunkDurationMs(chunk)
        this.pump()
      }
      item.state = item.chunks.length > 0 ? 'done' : 'failed'
      this.ctx.emit({ type: 'agent-sentence-audio', displayText: item.displayText, durationMs: item.durationMs })
    } catch (cause) {
      if (this.cancelled) return
      item.state = item.chunks.length > 0 ? 'done' : 'failed'
      this.ctx.emit({ type: 'agent-sentence-audio', displayText: item.displayText, durationMs: item.durationMs })
      this.ctx.fail({ code: 'tts-unavailable', message: 'The voice failed on one sentence; it was skipped', fatal: false, cause })
    }
    this.pump()
  }

  private async drain(): Promise<void> {
    if (this.draining) return
    this.draining = true
    await this.ctx.ports.sink.whenDrained()
    this.settle(this.cancelled ? 'cancelled' : 'finished')
  }

  private settle(outcome: SpeechOutcome): void {
    this.resolveOutcome(outcome)
  }
}
