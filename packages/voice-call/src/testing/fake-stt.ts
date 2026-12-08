import type { PcmChunk } from '../domain/audio'
import { chunkDurationMs } from '../domain/audio'
import type { SpeechToText, SttOptions, SttResult, SttSession, Unsubscribe } from '../ports/stt'

/** What one recognition session will say: partials appear as audio is pushed, then the final text. */
export interface SttUtterance {
  readonly partials?: readonly string[]
  readonly final: string
}

export interface FakeSttOptions {
  readonly sampleRate?: number
  /** Audio, in ms, needed for each further partial to appear. */
  readonly partialEveryMs?: number
  readonly failOpen?: boolean
}

export class FakeSttSession implements SttSession {
  pushedMs = 0
  finished = false
  cancelled = false
  private revealed = 0
  private readonly listeners = new Set<(text: string) => void>()

  constructor(
    readonly utterance: SttUtterance,
    private readonly partialEveryMs: number,
  ) {}

  push(chunk: PcmChunk): void {
    if (this.finished || this.cancelled) return
    this.pushedMs += chunkDurationMs(chunk)
    const partials = this.utterance.partials ?? []
    while (this.revealed < partials.length && this.pushedMs >= (this.revealed + 1) * this.partialEveryMs) {
      const text = partials[this.revealed++]
      for (const listener of this.listeners) listener(text)
    }
  }

  onPartial(listener: (text: string) => void): Unsubscribe {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  async finish(): Promise<SttResult> {
    this.finished = true
    return { text: this.utterance.final }
  }

  cancel(): void {
    this.cancelled = true
  }
}

/** Recogniser whose results are scripted per session, in the order the sessions are opened. */
export class FakeStt implements SpeechToText {
  readonly id = 'fake-stt'
  readonly sampleRate: number
  readonly sessions: FakeSttSession[] = []
  readonly openOptions: (SttOptions | undefined)[] = []
  private readonly script: SttUtterance[] = []
  private readonly partialEveryMs: number
  private readonly failOpen: boolean

  constructor(options: FakeSttOptions = {}) {
    this.sampleRate = options.sampleRate ?? 16000
    this.partialEveryMs = options.partialEveryMs ?? 200
    this.failOpen = options.failOpen ?? false
  }

  /** Adds the result of the next session that is opened. */
  enqueue(...utterances: SttUtterance[]): this {
    this.script.push(...utterances)
    return this
  }

  async open(options?: SttOptions): Promise<SttSession> {
    this.openOptions.push(options)
    if (this.failOpen) throw new Error('fake stt: open failed')
    const session = new FakeSttSession(this.script.shift() ?? { final: '' }, this.partialEveryMs)
    this.sessions.push(session)
    return session
  }
}
