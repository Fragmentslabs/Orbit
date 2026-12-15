import { describe, expect, it } from "vitest"
import { formatBytes } from "./storage-format"

describe("formatBytes", () => {
  it("formats by magnitude", () => {
    expect(formatBytes(0)).toBe("0 B")
    expect(formatBytes(512)).toBe("512 B")
    expect(formatBytes(1536)).toBe("2 KB")
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB")
    expect(formatBytes(41 * 1024 ** 3)).toBe("41.0 GB")
  })
  it("treats invalid input as empty", () => {
    expect(formatBytes(-1)).toBe("0 B")
    expect(formatBytes(Number.NaN)).toBe("0 B")
  })
})
