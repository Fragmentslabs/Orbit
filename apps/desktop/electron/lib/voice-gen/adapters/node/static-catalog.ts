import type { SpeechModelSpec } from '@shared/voice-gen'
import type { SpeechCatalogPort } from '../../ports/storage'

/** A catalog that is a fixed list (the built-in one, or a test's). */
export class StaticSpeechCatalog implements SpeechCatalogPort {
  constructor(private readonly specs: SpeechModelSpec[]) {}
  async list(): Promise<SpeechModelSpec[]> {
    return this.specs.map((spec) => ({ ...spec, origin: spec.origin ?? 'builtin' }))
  }
  async get(id: string): Promise<SpeechModelSpec | undefined> {
    return (await this.list()).find((spec) => spec.id === id)
  }
}
