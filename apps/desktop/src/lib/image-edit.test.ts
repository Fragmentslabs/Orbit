import { describe, expect, it } from "vitest"
import {
  IMAGE_STYLES,
  describeReferences,
  paddingFor,
  promptGuidance,
  referenceStrength,
  resolveMentions,
  stepOptions,
  pickSteps,
  withStyle,
  withVariationHint,
} from "./image-edit"

describe("paddingFor", () => {
  it("grows a square to 16:9 by adding to the sides, evenly", () => {
    expect(paddingFor(1000, 1000, "16:9")).toEqual({ top: 0, bottom: 0, left: 389, right: 389 })
  })
  it("grows a wide picture to 1:1 by adding top and bottom", () => {
    expect(paddingFor(1600, 800, "1:1")).toEqual({ left: 0, right: 0, top: 400, bottom: 400 })
  })
  it("returns null when the picture already has the proportion", () => {
    expect(paddingFor(1920, 1080, "16:9")).toBeNull()
  })
  it("adds a share on every side", () => {
    expect(paddingFor(400, 200, "around-25")).toEqual({ left: 50, right: 50, top: 25, bottom: 25 })
  })
})

describe("withStyle", () => {
  const style = IMAGE_STYLES.find((s) => s.id === "watercolor")
  it("appends the style in the shape each model reads", () => {
    expect(withStyle("a fox", style, "keywords", false)).toBe(`a fox, ${style!.prompt}`)
    expect(withStyle("a fox", style, "natural", false)).toMatch(/^a fox\. Style: /)
    expect(withStyle("make it night", style, "natural", true)).toMatch(/Render it as/)
  })
  it("leaves the prompt alone without a style", () => {
    expect(withStyle("  a fox ", undefined, "natural", false)).toBe("a fox")
  })
})

describe("references and variation", () => {
  it("describes only the pictures that have a role", () => {
    expect(describeReferences(["character", "reference", "style"])).toBe(
      "Image 1 is the character. Image 3 is the visual style to follow.",
    )
    expect(describeReferences(["reference", "reference"])).toBe("")
  })

  it("turns @N into image N, only for pictures that exist", () => {
    expect(resolveMentions("@1 walks in @2", 2)).toBe("image 1 walks in image 2")
    expect(resolveMentions("mail me @3 or @0", 2)).toBe("mail me @3 or @0")
  })

  it("gives a real strength to redrawing models and words to instructed ones", () => {
    expect(referenceStrength("loose", "img2img").strength).toBeGreaterThan(referenceStrength("faithful", "img2img").strength!)
    expect(referenceStrength("balanced", "instruct")).toEqual({})
    expect(referenceStrength("faithful", "instruct").hint).toMatch(/very close/)
  })

  it("only offers prompt strength to models that use guidance", () => {
    expect(promptGuidance("strict", 1)).toBeUndefined()
    expect(promptGuidance("balanced", 7)).toBe(7)
    expect(promptGuidance("strict", 7)).toBe(10.5)
    expect(promptGuidance("free", 7)).toBeLessThan(7)
  })

  it("keeps the first picture as asked and varies the others", () => {
    expect(withVariationHint("a fox", 0, "natural")).toBe("a fox")
    expect(withVariationHint("a fox", 1, "natural")).toBe("a fox (wide shot)")
    expect(withVariationHint("a fox", 2, "keywords")).toBe("a fox, close-up")
  })
})

describe("stepOptions", () => {
  it("offers round numbers around the model's own steps, always including it", () => {
    expect(stepOptions(4)).toEqual([2, 3, 4, 6, 8])
    expect(stepOptions(8)).toEqual([4, 6, 8, 12, 16])
    expect(stepOptions(6)).toEqual([3, 4, 6, 8, 12])
  })
  it("never goes below one step or above fifty and has no duplicates", () => {
    expect(stepOptions(1)).toEqual([1, 2])
    expect(Math.max(...stepOptions(40))).toBe(50)
    expect(new Set(stepOptions(2)).size).toBe(stepOptions(2).length)
  })
})

describe("pickSteps", () => {
  it("keeps a saved choice that is still offered and falls back to the model's own otherwise", () => {
    expect(pickSteps(6, 8)).toBe(6)
    expect(pickSteps(undefined, 8)).toBe(8)
    expect(pickSteps(7, 8)).toBe(8)
  })
})
