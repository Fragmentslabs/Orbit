import { describe, expect, it } from "vitest"
import { RECENT_MARK, scoreModelSearch, SEARCH_SEPARATOR } from "./model-search"

const item = (provider: string, model: string, id = model.toLowerCase().replace(/\s+/g, "-"), ...rest: string[]) =>
  [provider, model, id, ...rest].join(SEARCH_SEPARATOR)

const rank = (search: string, items: string[]) =>
  items
    .map((value) => ({ value, score: scoreModelSearch(value, search) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.value)

describe("scoreModelSearch", () => {
  it("keeps everything for an empty search", () => {
    expect(scoreModelSearch(item("Codex", "GPT 6"), "")).toBeGreaterThan(0)
  })

  it("lists the provider that the text names before models that only contain it", () => {
    const items = [
      item("OpenRouter", "Codex Mini Free"),
      item("Local", "mycodex-7b"),
      item("Codex", "GPT 6"),
      item("Anthropic", "Claude Sonnet"),
    ]
    const ranked = rank("codex", items)
    expect(ranked[0]).toBe(item("Codex", "GPT 6"))
    expect(ranked).not.toContain(item("Anthropic", "Claude Sonnet"))
  })

  it("ranks a whole match over a start, a start over a word start, and that over the middle", () => {
    const items = [
      item("P", "xx grok yy"),
      item("P", "Mygrok"),
      item("P", "Grok Fast"),
      item("P", "Grok"),
    ]
    expect(rank("grok", items)).toEqual([item("P", "Grok"), item("P", "Grok Fast"), item("P", "xx grok yy"), item("P", "Mygrok")])
  })

  it("needs every word of a longer search", () => {
    const items = [item("Claude Code", "Opus"), item("Claude Code", "Sonnet"), item("OpenCode", "Big Pickle")]
    expect(rank("claude opus", items)).toEqual([item("Claude Code", "Opus")])
  })

  it("ignores case and accents, and tolerates a dropped letter", () => {
    expect(scoreModelSearch(item("Antigravity", "Gêmeos"), "gemeos")).toBeGreaterThan(0)
    expect(scoreModelSearch(item("Antigravity", "Gemini"), "gmini")).toBeGreaterThan(0)
    expect(scoreModelSearch(item("Antigravity", "Gemini"), "zzz")).toBe(0)
  })

  it("puts a recent one one point under the same model in its group", () => {
    const plain = scoreModelSearch(item("Codex", "GPT 6"), "gpt")
    const recent = scoreModelSearch(item("Codex", "GPT 6", "gpt-6", RECENT_MARK), "gpt")
    expect(recent).toBe(plain - 1)
  })
})
