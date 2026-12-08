import { describe, expect, it } from "vitest"
import type { NoiseSuppressorProvider } from "./port"
import { NOISE_SUPPRESSOR_OFF, NoiseSuppressorRegistry } from "./registry"

const provider = (id: string): NoiseSuppressorProvider => ({
  id,
  sampleRate: 48000,
  create: async () => ({ node: {} as AudioNode, dispose: () => {} }),
})

describe("NoiseSuppressorRegistry", () => {
  it("lists off first and then the providers in registration order", () => {
    const registry = new NoiseSuppressorRegistry().register(provider("a")).register(provider("b"))
    expect(registry.options().map((option) => option.id)).toEqual([NOISE_SUPPRESSOR_OFF, "a", "b"])
  })

  it("finds a provider by id and knows nothing about off or unknown ids", () => {
    const a = provider("a")
    const registry = new NoiseSuppressorRegistry().register(a)
    expect(registry.get("a")).toBe(a)
    expect(registry.get(NOISE_SUPPRESSOR_OFF)).toBeUndefined()
    expect(registry.get("gone")).toBeUndefined()
    expect(registry.get(null)).toBeUndefined()
  })

  it("refuses duplicates and the reserved id", () => {
    const registry = new NoiseSuppressorRegistry().register(provider("a"))
    expect(() => registry.register(provider("a"))).toThrow()
    expect(() => registry.register(provider(NOISE_SUPPRESSOR_OFF))).toThrow()
  })
})
