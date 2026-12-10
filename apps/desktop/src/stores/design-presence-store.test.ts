import { beforeEach, describe, expect, it } from "vitest"
import { DESIGN_PRESENCE_TTL_MS } from "@shared/design-remote"
import { presenceColor, useDesignPresence } from "./design-presence-store"

const seen = (id: string) => useDesignPresence.getState().byDesign[id]

beforeEach(() => useDesignPresence.setState({ byDesign: {} }))

describe("who else is on a canvas", () => {
  it("keeps one entry per machine and replaces it on each heartbeat", () => {
    const { apply } = useDesignPresence.getState()
    apply({ id: "dsg_a", from: "mac", name: "MacBook", files: ["a.html"] }, 1000)
    apply({ id: "dsg_a", from: "mac", name: "MacBook", files: ["b.html"] }, 2000)
    expect(seen("dsg_a")).toEqual({ mac: { name: "MacBook", files: ["b.html"], at: 2000 } })
  })

  it("forgets a machine that lets go, and the canvas with no one left", () => {
    const { apply } = useDesignPresence.getState()
    apply({ id: "dsg_a", from: "mac", name: "MacBook", files: ["a.html"] })
    apply({ id: "dsg_a", from: "pc", name: "PC", files: ["a.html"] })
    apply({ id: "dsg_a", from: "mac", name: "MacBook", files: [] })
    expect(Object.keys(seen("dsg_a")!)).toEqual(["pc"])
    apply({ id: "dsg_a", from: "pc", name: "PC", files: [] })
    expect(seen("dsg_a")).toBeUndefined()
  })

  it("expires a machine whose heartbeat stopped, and touches nothing when none did", () => {
    const { apply, prune } = useDesignPresence.getState()
    apply({ id: "dsg_a", from: "mac", name: "MacBook", files: ["a.html"] }, 0)
    const before = useDesignPresence.getState().byDesign
    prune(DESIGN_PRESENCE_TTL_MS - 1)
    expect(useDesignPresence.getState().byDesign).toBe(before)
    prune(DESIGN_PRESENCE_TTL_MS + 1)
    expect(seen("dsg_a")).toBeUndefined()
  })

  it("gives a machine the same colour every time", () => {
    expect(presenceColor("MacBook")).toBe(presenceColor("MacBook"))
    expect(presenceColor("MacBook")).not.toBe(presenceColor("Desktop"))
  })
})
