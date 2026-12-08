import type { PcmChunk, SpeechToText, SttOptions, SttResult, SttSession, Unsubscribe } from '@orbit/voice-call'
import type { SttGateway, SttPreferences } from './gateway'

/** What the facade's engines take: 16 kHz mono PCM16, so nothing is resampled on this path. */
export const ORBIT_STT_SAMPLE_RATE = 16000

export interface OrbitSttAdapterOptions {
  readonly gateway: SttGateway
  /** The user's engine/model/language choice, read each time an utterance opens. */
  readonly preferences: () => SttPreferences
}

/**
 * `SpeechToText` over Orbit's dictation engines (Parakeet or Whisper, whichever the user chose in
 * Settings → Voice).
 *
 * `SttOptions.language` overrides the setting; `SttOptions.vocabulary` is accepted but ignored,
 * because the engine facade has no hotword / initial-prompt input yet.
 */
export class OrbitSttAdapter implements SpeechToText {
  readonly id = 'orbit-dictation'
  readonly sampleRate = ORBIT_STT_SAMPLE_RATE

  constructor(private readonly options: OrbitSttAdapterOptions) {}

  async open(options: SttOptions = {}): Promise<SttSession> {
    const preferences = this.options.preferences()
    const session = new OrbitSttSession(this.options.gateway)
    await session.start({
      ...preferences,
      language: options.language || preferences.language,
      sampleRate: this.sampleRate,
    })
    return session
  }
}

class OrbitSttSession implements SttSession {
  private id: string | null = null
  private readonly listeners = new Set<(text: string) => void>()
  private pushedSamples = 0
  private closed = false
  private finishing: Promise<SttResult> | null = null

  constructor(private readonly gateway: SttGateway) {}

  async start(request: Parameters<SttGateway['start']>[0]): Promise<void> {
    const { id } = await this.gateway.start(request, (text) => this.emitPartial(text))
    this.id = id
  }

  push(chunk: PcmChunk): void {
    if (this.closed || this.id === null || chunk.samples.length === 0) return
    if (chunk.sampleRate !== ORBIT_STT_SAMPLE_RATE) {
      throw new RangeError(`OrbitSttAdapter expects ${ORBIT_STT_SAMPLE_RATE} Hz audio, got ${chunk.sampleRate} Hz`)
    }
    this.pushedSamples += chunk.samples.length
    const { samples } = chunk
    // Copy: the caller may reuse the chunk's buffer once `push` returns.
    this.gateway.push(this.id, Buffer.from(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength)))
  }

  onPartial(listener: (text: string) => void): Unsubscribe {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  finish(): Promise<SttResult> {
    this.finishing ??= this.close()
    return this.finishing
  }

  cancel(): void {
    if (this.closed) return
    this.closed = true
    this.listeners.clear()
    const id = this.id
    if (id !== null) void this.gateway.cancel(id).catch(() => {})
  }

  private async close(): Promise<SttResult> {
    if (this.closed || this.id === null) return { text: '' }
    this.closed = true
    const id = this.id
    // Nothing was said: the engine has nothing to transcribe, so just release the session.
    if (this.pushedSamples === 0) {
      this.listeners.clear()
      await this.gateway.cancel(id).catch(() => {})
      return { text: '' }
    }
    try {
      const { text } = await this.gateway.stop(id)
      return { text: text.trim() }
    } finally {
      this.listeners.clear()
    }
  }

  private emitPartial(text: string): void {
    if (this.closed) return
    for (const listener of [...this.listeners]) {
      try {
        listener(text)
      } catch {
        // a listener belongs to the call; its error cannot take the engine down
      }
    }
  }
}
