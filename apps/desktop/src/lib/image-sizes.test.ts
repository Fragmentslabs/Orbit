import { describe, expect, it } from "vitest"
import type { ImageModelSpec, ImageRecord } from "@shared/image-gen"
import { estimateSeconds, formatBytes, sizeChoices, sizeForAspect } from "./image-sizes"

const spec = {
  generator: { nativeSize: 512, maxSize: 1024, sizeMultiple: 16, defaults: { steps: 4, guidance: 1, sampler: "euler" }, negativePrompt: false },
} as ImageModelSpec

describe("image sizes", () => {
  it("keeps the longest side and snaps the other to the model multiple", () => {
    expect(sizeForAspect("1:1", 512, 16)).toEqual({ width: 512, height: 512 })
    expect(sizeForAspect("16:9", 1024, 16)).toEqual({ width: 1024, height: 576 })
    expect(sizeForAspect("9:16", 512, 64)).toEqual({ width: 320, height: 512 })
  })

  it("offers the draft size and the steps up to the model maximum", () => {
    expect(sizeChoices(spec)).toEqual([512, 768, 1024])
    expect(sizeChoices({ generator: { ...spec.generator!, maxSize: 512 } } as ImageModelSpec)).toEqual([512])
  })

  it("estimates from the last image of the same model and size", () => {
    const record = (over: Partial<ImageRecord>) => ({ origin: "generated", modelId: "m", width: 512, height: 512, durationMs: 4200, ...over }) as ImageRecord
    expect(estimateSeconds([record({})], "m", 512)).toBe(4)
    expect(estimateSeconds([record({})], "m", 768)).toBeNull()
    expect(estimateSeconds([record({ modelId: "other" })], "m", 512)).toBeNull()
  })

  it("formats sizes", () => {
    expect(formatBytes(2_460_378_560)).toBe("2.3 GB")
    expect(formatBytes(18_000_000)).toBe("17 MB")
  })
})
