import type { NoiseSuppressorOption, NoiseSuppressorProvider } from "./port"

/** "No extra suppression": the browser's own processing is all there is. Never a provider. */
export const NOISE_SUPPRESSOR_OFF = "off"

/**
 * The suppressors the app knows. Providers are registered, not hard-wired: the settings screen
 * lists `options()` and the audio session asks `get(id)`, so neither knows any model by name.
 */
export class NoiseSuppressorRegistry {
  private readonly providers = new Map<string, NoiseSuppressorProvider>()

  register(provider: NoiseSuppressorProvider): this {
    if (provider.id === NOISE_SUPPRESSOR_OFF) throw new Error(`"${NOISE_SUPPRESSOR_OFF}" is reserved`)
    if (this.providers.has(provider.id)) throw new Error(`noise suppressor already registered: ${provider.id}`)
    this.providers.set(provider.id, provider)
    return this
  }

  /** The provider of an id, or undefined for "off" and for an id this build does not know. */
  get(id: string | null | undefined): NoiseSuppressorProvider | undefined {
    return id ? this.providers.get(id) : undefined
  }

  /** "Off" first, then the registered ones in registration order. */
  options(): NoiseSuppressorOption[] {
    return [{ id: NOISE_SUPPRESSOR_OFF }, ...[...this.providers.keys()].map((id) => ({ id }))]
  }
}
