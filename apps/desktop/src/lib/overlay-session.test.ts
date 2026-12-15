import { describe, expect, it } from "vitest"
import { OVERLAY_THREAD_TTL_MS, overlayThreadIsFresh, planOverlayCleanup } from "./overlay-session"

describe("overlayThreadIsFresh", () => {
  const now = 1_000_000_000

  it("goes on in the same thread a little after the last message", () => {
    expect(overlayThreadIsFresh(now - 30_000, now)).toBe(true)
    expect(overlayThreadIsFresh(now - OVERLAY_THREAD_TTL_MS, now)).toBe(true)
  })

  it("starts a new one after a long pause", () => {
    expect(overlayThreadIsFresh(now - OVERLAY_THREAD_TTL_MS - 1, now)).toBe(false)
    expect(overlayThreadIsFresh(now - 24 * 3_600_000, now)).toBe(false)
  })

  it("keeps the thread when the clock went back", () => {
    expect(overlayThreadIsFresh(now + 5_000, now)).toBe(true)
  })

  it("does not trust a missing time", () => {
    expect(overlayThreadIsFresh(Number.NaN, now)).toBe(false)
  })
})

describe("planOverlayCleanup", () => {
  const now = 1_000_000_000
  const old = now - OVERLAY_THREAD_TTL_MS - 1
  const base = { overlay: true as const, pinned: false, updatedAt: old }

  it("deletes stale overlay chats only", () => {
    const plan = planOverlayCleanup(
      [
        { id: "a", ...base },
        { id: "fresh", ...base, updatedAt: now - 1000 },
        { id: "normal", pinned: false, updatedAt: old },
      ],
      now,
      new Set(),
    )
    expect(plan).toEqual(["a"])
  })

  it("spares pinned, running and the kept one", () => {
    const plan = planOverlayCleanup(
      [
        { id: "pin", ...base, pinned: true },
        { id: "run", ...base },
        { id: "keep", ...base },
        { id: "gone", ...base },
      ],
      now,
      new Set(["run"]),
      "keep",
    )
    expect(plan).toEqual(["gone"])
  })
})
