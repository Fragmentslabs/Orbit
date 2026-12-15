import type { ImageModelSpec } from '@shared/image-gen'
import { ImageEngineError } from '../domain/errors'
import type { ImageGeneratorPort, ImageUpscalerPort } from '../ports/engine'

/**
 * Picks the adapter that runs a model: the `engine` field of the declaration is the key.
 *
 * This is the only place that knows several adapters exist. The service asks it for "the
 * generator for this model" and gets a port back, so adding a runtime means registering one
 * more adapter, and trying another model of an existing runtime means adding data.
 */
export class EngineRegistry {
  private readonly generators = new Map<string, ImageGeneratorPort>()
  private readonly upscalers = new Map<string, ImageUpscalerPort>()

  registerGenerator(adapter: ImageGeneratorPort): this {
    this.generators.set(adapter.engine, adapter)
    return this
  }

  registerUpscaler(adapter: ImageUpscalerPort): this {
    this.upscalers.set(adapter.engine, adapter)
    return this
  }

  generatorFor(model: ImageModelSpec): ImageGeneratorPort {
    const adapter = this.generators.get(model.engine)
    if (!adapter) throw new ImageEngineError('engine-unavailable', `no image generator for the engine "${model.engine}"`)
    return adapter
  }

  upscalerFor(model: ImageModelSpec): ImageUpscalerPort {
    const adapter = this.upscalers.get(model.engine)
    if (!adapter) throw new ImageEngineError('engine-unavailable', `no image upscaler for the engine "${model.engine}"`)
    return adapter
  }

  /** Releases every adapter (the app is quitting, or memory is needed). */
  async releaseAll(): Promise<void> {
    const adapters = [...this.generators.values(), ...this.upscalers.values()]
    await Promise.allSettled(adapters.map((adapter) => adapter.release()))
  }
}
