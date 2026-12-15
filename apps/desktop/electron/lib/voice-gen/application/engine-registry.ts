import type { SpeechModelSpec } from '@shared/voice-gen'
import { VoiceEngineError } from '../domain/errors'
import type { SpeechEnginePort } from '../ports/speech-engine'

/** Picks the adapter that runs a model: the `engine` field of the declaration is the key. */
export class SpeechEngineRegistry {
  private readonly engines = new Map<string, SpeechEnginePort>()

  register(adapter: SpeechEnginePort): this {
    this.engines.set(adapter.engine, adapter)
    return this
  }

  for(model: SpeechModelSpec): SpeechEnginePort {
    const adapter = this.engines.get(model.engine)
    if (!adapter) throw new VoiceEngineError('engine-unavailable', `no speech engine for "${model.engine}"`)
    return adapter
  }

  /** Is anything running? */
  running(): { running: boolean; modelId?: string } {
    for (const adapter of this.engines.values()) {
      const status = adapter.status()
      if (status.running) return status
    }
    return { running: false }
  }

  async releaseAll(): Promise<void> {
    await Promise.allSettled([...this.engines.values()].map((adapter) => adapter.release()))
  }
}
