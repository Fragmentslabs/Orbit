import { describe, expect, it } from "vitest"
import type { ChatMessage } from "@shared/chat"
import { callSpeech, speechText, takeSpeakable } from "./voice-call"
// The same answers the realtime engine is tested with: both engines must keep the same promises.
import { ANSWER_FIXTURES, generatedAnswers, streamIn, type AnswerFixture } from "../../../../packages/voice-call/src/testing/answers"

/**
 * The classic call (composer) decides what to say from the growing message: `callSpeech` picks
 * the speakable part, `takeSpeakable` releases it sentence by sentence and `speechText` cleans each
 * piece. This replays that loop the way `use-voice-call` runs it, with the answer streaming in.
 */
function spokenByClassicCall(text: string, chunkSize: number): string[] {
  const message = (written: string) =>
    ({ id: "m", role: "assistant", createdAt: 0, parts: [{ type: "text", text: written }] }) as unknown as ChatMessage
  const said: string[] = []
  let written = ""
  let offset = 0
  const say = (chunk: string) => {
    const spoken = speechText(chunk)
    if (spoken) said.push(spoken)
  }
  for (const delta of streamIn(text, chunkSize)) {
    written += delta
    const { chunk, next } = takeSpeakable(callSpeech(message(written)).lead, offset, false)
    offset = next
    if (chunk) say(chunk)
  }
  const { chunk } = takeSpeakable(callSpeech(message(written)).lead, offset, true)
  if (chunk) say(chunk)
  return said
}

const normalise = (text: string) => text.replace(/\s+/g, " ").trim()
const wordsOf = (text: string) => text.split(/\s+/).filter(Boolean).length

describe.each(ANSWER_FIXTURES.map((fixture) => [fixture.name, fixture] as const))("classic call hears: %s", (_name, fixture: AnswerFixture) => {
  it("says the openings and never what only makes sense on screen", () => {
    const spoken = spokenByClassicCall(fixture.text, 11).join(" ")
    for (const fragment of fixture.heard) expect(spoken, `missing: ${fragment}`).toContain(fragment)
    // The classic cleaner has no "link" word and does not spell numbers: only check what it owns.
    for (const fragment of fixture.silent) expect(spoken, `leaked: ${fragment}`).not.toContain(fragment)
    if (fixture.maxWords) expect(wordsOf(spoken)).toBeLessThanOrEqual(fixture.maxWords)
  })

  it("is the same whatever size the pieces arrive in", () => {
    const reference = normalise(spokenByClassicCall(fixture.text, 0).join(" "))
    for (const size of [1, 3, 7, 29]) {
      expect(normalise(spokenByClassicCall(fixture.text, size).join(" ")), `chunks of ${size}`).toBe(reference)
    }
  })
})

describe("classic call properties over generated answers", () => {
  const cases = generatedAnswers(20260101, 300)
  const subsequence = (small: string, big: string) => {
    let at = 0
    for (const char of small) {
      at = big.indexOf(char, at)
      if (at === -1) return false
      at += 1
    }
    return true
  }

  it("what is spoken never depends on how the text was cut into pieces", () => {
    for (const { text } of cases) {
      const reference = normalise(spokenByClassicCall(text, 0).join(" "))
      for (const size of [1, 5, 17]) {
        expect(normalise(spokenByClassicCall(text, size).join(" ")), `size ${size}: ${JSON.stringify(text)}`).toBe(reference)
      }
    }
  })

  it("never lets a fence, its content or a table row through", () => {
    for (const { text } of cases) {
      const spoken = spokenByClassicCall(text, 9).join("\n")
      expect(spoken).not.toContain("```")
      expect(spoken).not.toContain("graph TD")
      expect(spoken).not.toContain("-->")
    }
  })

  it("stays a piece of what was written: the digest drops text, it never invents or reorders", () => {
    for (const { text } of cases) {
      const spoken = spokenByClassicCall(text, 9).join("").replace(/\s+/g, "")
      // speechText removes markup characters too, so compare against the text with those taken out as well.
      const written = text.replace(/[\s*`|\[\]()#>_~-]/g, "")
      expect(subsequence(spoken.replace(/[*`|\[\]()#>_~-]/g, ""), written), JSON.stringify(text)).toBe(true)
    }
  })
})

