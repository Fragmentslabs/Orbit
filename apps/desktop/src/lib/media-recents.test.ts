import { describe, expect, it } from "vitest"
import type { MediaEntry } from "@shared/media"
import { pickRecents } from "./media-recents"

const entry = (id: string, patch: Partial<MediaEntry> = {}): MediaEntry => ({
  id,
  path: `/x/${id}`,
  size: 1,
  createdAt: 1000,
  source: "chat",
  ...patch,
})

const base = { modeSessionIds: new Set(["s1", "s2"]), limit: 4 }

describe("pickRecents", () => {
  it("ranks by last modification, not by creation", () => {
    const old = entry("old.png", { createdAt: 100, updatedAt: 9000, sessionId: "s1" })
    const fresh = entry("fresh.png", { createdAt: 5000, sessionId: "s1" })
    expect(pickRecents([fresh, old], base).map((e) => e.id)).toEqual(["old.png", "fresh.png"])
  })

  it("puts what the open conversation made or modified first", () => {
    const other = entry("other.png", { createdAt: 9000, sessionId: "s2" })
    const mine = entry("mine.png", { createdAt: 100, sessionId: "s1" })
    const out = pickRecents([other, mine], { ...base, currentSessionId: "s1" })
    expect(out.map((e) => e.id)).toEqual(["mine.png", "other.png"])
  })

  it("counts a forked chat's linked pieces as its own", () => {
    const linked = entry("linked.png", { createdAt: 100, sessionId: "s2", linkedSessionIds: ["s1"] })
    const other = entry("other.png", { createdAt: 9000, sessionId: "s2" })
    expect(pickRecents([other, linked], { ...base, currentSessionId: "s1" })[0].id).toBe("linked.png")
  })

  it("lets a version's edit lift its whole group", () => {
    const root = entry("root.png", { createdAt: 100, sessionId: "s1" })
    const v2 = entry("v2.png", { createdAt: 200, parentId: "root.png", sessionId: "s1" })
    const other = entry("other.png", { createdAt: 5000, sessionId: "s1" })
    const out = pickRecents([root, v2, other], { ...base })
    expect(out.map((e) => e.id)).toEqual(["other.png", "v2.png"])
  })

  it("keeps pieces from other modes' chats out, and respects the limit", () => {
    const foreign = entry("foreign.png", { sessionId: "elsewhere" })
    const many = Array.from({ length: 6 }, (_, i) => entry(`m${i}.png`, { createdAt: 1000 + i, sessionId: "s1" }))
    const out = pickRecents([foreign, ...many], { ...base, limit: 4 })
    expect(out).toHaveLength(4)
    expect(out.map((e) => e.id)).not.toContain("foreign.png")
  })
})
