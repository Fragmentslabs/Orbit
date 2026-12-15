import { describe, expect, it } from "vitest"
import { machineNotice } from "./image-machine"

describe("machineNotice", () => {
  it("says nothing on a Mac where the model fits comfortably", () => {
    expect(machineNotice("darwin", "comfortable")).toBeNull()
  })
  it("warns about memory when the recommended model is tight or too heavy", () => {
    expect(machineNotice("darwin", "tight")).toBe("memory")
    expect(machineNotice("darwin", "too-heavy")).toBe("memory")
  })
  it("warns that Windows and Linux run on the CPU", () => {
    expect(machineNotice("win32", "comfortable")).toBe("cpu")
    expect(machineNotice("linux", "comfortable")).toBe("cpu")
  })
  it("combines both, and does not warn about memory before the catalog is known", () => {
    expect(machineNotice("win32", "too-heavy")).toBe("both")
    expect(machineNotice("darwin", undefined)).toBeNull()
  })
})
