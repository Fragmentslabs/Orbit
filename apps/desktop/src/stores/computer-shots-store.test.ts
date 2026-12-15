import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ComputerShot } from "@shared/computer"

vi.mock("@/src/lib/ipc", () => ({ computerApi: { activity: vi.fn(), onEvent: vi.fn(), shot: vi.fn() } }))

import { appendShot, MAX_SHOTS, useComputerShotsStore } from "./computer-shots-store"

const shot = (at: number, dataUrl = `img-${at}`): ComputerShot => ({ dataUrl, width: 10, height: 10, app: "Electron", at, marker: null })

describe("appendShot", () => {
  it("appends new images in order", () => {
    expect(appendShot([shot(1)], shot(2)).map((s) => s.at)).toEqual([1, 2])
  })

  it("ignores the same capture twice", () => {
    const list = [shot(1)]
    expect(appendShot(list, shot(1))).toBe(list)
  })

  it("replaces the last one when only the marker changed", () => {
    const next = appendShot([shot(1, "same")], shot(2, "same"))
    expect(next).toHaveLength(1)
    expect(next[0].at).toBe(2)
  })

  it("drops the oldest past the limit", () => {
    let list: ComputerShot[] = []
    for (let i = 1; i <= MAX_SHOTS + 3; i++) list = appendShot(list, shot(i))
    expect(list).toHaveLength(MAX_SHOTS)
    expect(list[0].at).toBe(4)
  })
})

describe("useComputerShotsStore", () => {
  beforeEach(() => useComputerShotsStore.setState({ runs: {} }))

  it("keeps a run per conversation", () => {
    const { add } = useComputerShotsStore.getState()
    add("a", 100, shot(1))
    add("b", 200, shot(2))
    expect(useComputerShotsStore.getState().runs.a.shots).toHaveLength(1)
    expect(useComputerShotsStore.getState().runs.b.shots).toHaveLength(1)
  })

  it("starts a fresh run when the control begins again", () => {
    const { add, begin } = useComputerShotsStore.getState()
    add("a", 100, shot(1))
    begin("a", 300)
    expect(useComputerShotsStore.getState().runs.a.shots).toEqual([])
  })

  it("does not reset a run that is still the same control", () => {
    const { add, begin } = useComputerShotsStore.getState()
    add("a", 100, shot(1))
    begin("a", 100)
    expect(useComputerShotsStore.getState().runs.a.shots).toHaveLength(1)
  })

  it("dismiss forgets the images", () => {
    const { add, dismiss } = useComputerShotsStore.getState()
    add("a", 100, shot(1))
    dismiss("a")
    expect(useComputerShotsStore.getState().runs.a).toBeUndefined()
  })
})
