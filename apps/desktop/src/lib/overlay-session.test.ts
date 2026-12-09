import { describe, expect, it } from "vitest"
import { OVERLAY_THREAD_TTL_MS, overlayThreadIsFresh } from "./overlay-session"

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
