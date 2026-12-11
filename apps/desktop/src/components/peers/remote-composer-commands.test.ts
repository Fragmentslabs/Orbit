import { describe, expect, it } from "vitest"
import { Bot, Search } from "lucide-react"
import type { TFunction } from "i18next"
import { remoteModeToggles } from "./remote-composer-commands"

const t = ((key: string) => key) as unknown as TFunction

describe("remote mode toggles", () => {
  it("use the same icons as the local composers", () => {
    const toggles = remoteModeToggles("code", {}, () => {}, t)
    expect(toggles.find((m) => m.key === "search")?.icon).toBe(Search)
    expect(toggles.find((m) => m.key === "subagents")?.icon).toBe(Bot)
  })
})
