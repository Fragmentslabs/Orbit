import { describe, expect, it } from "vitest"
import { OMNIVOICE_FILES, OMNIVOICE_VOICE_REFS, omnivoiceLanguage } from "./constants"
import { plausibleDuration } from "./engine"
import { pinningProblems } from "../../model-pinning"

describe("OmniVoice (temporary test voice)", () => {
  it("downloads only from commit-pinned HuggingFace URLs, with exact sizes and a sha256", () => {
    for (const file of OMNIVOICE_FILES) expect(pinningProblems(file)).toEqual([])
  })

  it("maps only the languages that were listened to", () => {
    expect(omnivoiceLanguage("pt")).toBe("Portuguese")
    expect(omnivoiceLanguage("pt-BR")).toBe("Portuguese")
    expect(omnivoiceLanguage("en")).toBe("English")
    expect(omnivoiceLanguage("ja")).toBeNull()
    expect(omnivoiceLanguage(undefined)).toBeNull()
  })

  it("has a transcript for each fixed voice (the server cannot clone without it)", () => {
    for (const ref of Object.values(OMNIVOICE_VOICE_REFS)) {
      expect(ref.text.length).toBeGreaterThan(10)
      expect(ref.file).toMatch(/\.wav$/)
    }
  })
})

describe("plausibleDuration", () => {
  const sentence = "Oi! Tudo bem? Posso te ajudar com isso agora." // 45 chars: ~2.8 s in the real runs

  it("accepts a normal clip", () => {
    expect(plausibleDuration(sentence, 2800)).toBe(true)
    expect(plausibleDuration(sentence, 2000)).toBe(true)
  })

  it("rejects a clip far too long (the model rambled) or far too short (it cut off)", () => {
    expect(plausibleDuration(sentence, 10_000)).toBe(false)
    expect(plausibleDuration(sentence, 400)).toBe(false)
  })

  it("does not reject a very short text for being short", () => {
    expect(plausibleDuration("Olá.", 800)).toBe(true)
  })
})
