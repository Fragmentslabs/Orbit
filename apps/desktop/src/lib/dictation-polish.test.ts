import { describe, expect, it } from "vitest"
import { decidePolishSwap, isUndoAvailable, shouldRequestPolish } from "./dictation-polish"

const polished = (text: string) => ({ text, polished: true, original: "raw" })

describe("shouldRequestPolish", () => {
  it("needs the setting on and enough words", () => {
    expect(shouldRequestPolish(false, "one two three four five six seven")).toBe(false)
    expect(shouldRequestPolish(true, "one two three")).toBe(false)
    expect(shouldRequestPolish(true, "one two three four five six")).toBe(true)
  })
})

describe("decidePolishSwap", () => {
  const base = "Before."
  const applied = "Before. hm so uh we meet tuesday no wednesday"

  it("replaces the raw dictation while the field is untouched", () => {
    const swap = decidePolishSwap({ current: applied, applied, base, result: polished("We meet on Wednesday.") })
    expect(swap).toEqual({
      kind: "replace",
      next: "Before. We meet on Wednesday.",
      undo: { polished: "Before. We meet on Wednesday.", original: applied },
    })
  })

  it("keeps what the user typed in the meantime", () => {
    const swap = decidePolishSwap({ current: `${applied} and more`, applied, base, result: polished("x y") })
    expect(swap.kind).toBe("keep")
  })

  it("keeps when nothing was polished or the text is empty", () => {
    expect(decidePolishSwap({ current: applied, applied, base, result: null }).kind).toBe("keep")
    expect(decidePolishSwap({ current: applied, applied, base, result: { text: applied, polished: false, original: applied } }).kind).toBe("keep")
    expect(decidePolishSwap({ current: applied, applied, base, result: polished("  ") }).kind).toBe("keep")
  })

  it("works on an empty field", () => {
    const swap = decidePolishSwap({ current: "raw words", applied: "raw words", base: "", result: polished("Clean words.") })
    expect(swap).toMatchObject({ kind: "replace", next: "Clean words." })
  })
})

describe("isUndoAvailable", () => {
  const undo = { polished: "Clean.", original: "raw" }
  it("holds only while the field is exactly the polished text", () => {
    expect(isUndoAvailable("Clean.", undo)).toBe(true)
    expect(isUndoAvailable("Clean.!", undo)).toBe(false)
    expect(isUndoAvailable("Clean.", null)).toBe(false)
  })
})
