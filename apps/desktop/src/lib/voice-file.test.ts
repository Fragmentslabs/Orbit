import { describe, expect, it } from "vitest"
import { blobToBase64, extensionOf, pickableLanguages } from "./voice-file"

describe("voice-file", () => {
  it("reads the extension from the name, else from the mime type", () => {
    expect(extensionOf({ name: "Voice Memo.M4A" })).toBe("m4a")
    expect(extensionOf({ name: "take", type: "audio/mpeg" })).toBe("mp3")
    expect(extensionOf({ type: "audio/webm;codecs=opus" })).toBe("webm")
    expect(extensionOf({})).toBe("wav")
  })

  it("encodes a blob in base64", async () => {
    expect(await blobToBase64(new Blob([new Uint8Array([104, 105])]))).toBe("aGk=")
  })

  it("offers only real languages in the picker", () => {
    expect(pickableLanguages(["auto", "pt", "*", "en"])).toEqual(["pt", "en"])
  })
})
