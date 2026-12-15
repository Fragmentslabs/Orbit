import { describe, expect, it, vi } from "vitest"

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp/orbit-magpie-test", getAppPath: () => "/tmp/orbit-magpie-test" },
}))

const constants = await import("./constants")
const { splitFirstShort } = await import("./engine")
const { MAGPIE_FILES, magpieLanguage, runtimeArchiveFor, archiveFolder } = constants

describe("magpie catalog files", () => {
  it("are commit-pinned, sized and hashed (the same rule as every other model)", async () => {
    const { pinningProblems } = await import("../../model-pinning")
    for (const file of MAGPIE_FILES) expect(pinningProblems(file)).toEqual([])
  })
})

describe("magpieLanguage", () => {
  it("maps the short codes Orbit uses to the BCP-47 tags the runtime expects", () => {
    expect(magpieLanguage("pt")).toBe("pt-BR")
    expect(magpieLanguage("en")).toBe("en-US")
    expect(magpieLanguage("PT-br")).toBe("pt-BR")
  })

  it("returns null for languages Magpie does not speak, so the caller can fall back", () => {
    expect(magpieLanguage("ru")).toBeNull()
    expect(magpieLanguage("na")).toBeNull()
    expect(magpieLanguage(undefined)).toBeNull()
  })
})

describe("runtimeArchiveFor", () => {
  it("picks the Metal build on Apple Silicon and the Vulkan one on Windows x64", () => {
    expect(runtimeArchiveFor("darwin", "arm64")?.name).toContain("macos-aarch64-metal")
    expect(runtimeArchiveFor("win32", "x64")?.name).toContain("windows-x86_64-vulkan")
  })

  it("has no build for Intel Macs and Linux (the UI explains instead of failing)", () => {
    expect(runtimeArchiveFor("darwin", "x64")).toBeNull()
    expect(runtimeArchiveFor("linux", "x64")).toBeNull()
  })

  it("pins a version, a size and a 64-hex sha256", () => {
    const archive = runtimeArchiveFor("darwin", "arm64")!
    expect(archive.url).toContain("/v0.3.1/")
    expect(archive.bytes).toBeGreaterThan(0)
    expect(archive.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(archiveFolder(archive.name)).toBe("nemo-speech-0.3.1-macos-aarch64-metal")
    expect(archiveFolder("x.zip")).toBe("x")
  })
})

describe("splitFirstShort", () => {
  it("keeps a short text in one piece", () => {
    expect(splitFirstShort("Oi! Tudo bem?")).toHaveLength(1)
  })

  it("makes the first piece short, so the first sound comes out sooner", () => {
    const text =
      "Terminei de revisar o relatório e encontrei três pontos que merecem atenção. O prazo da entrega, o orçamento do segundo trimestre e a lista de responsáveis. Se quiser, eu te explico cada um com calma."
    const pieces = splitFirstShort(text)
    expect(pieces.length).toBeGreaterThan(1)
    expect(pieces[0].length).toBeLessThanOrEqual(80)
    // nothing is lost between the pieces
    expect(pieces.join(" ").replace(/\s+/g, " ")).toBe(text)
  })
})
