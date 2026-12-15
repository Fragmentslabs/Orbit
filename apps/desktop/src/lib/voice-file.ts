/** Base64 of a recording, without the `data:` prefix (the engine converts whatever it is). */
export async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ""
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  return btoa(binary)
}

/** The extension that tells the converter what a file is (`m4a`, `mp3`, `webm`...). */
export function extensionOf(file: { name?: string; type?: string }): string {
  const fromName = /\.([a-z0-9]+)$/i.exec(file.name ?? "")?.[1]
  if (fromName) return fromName.toLowerCase()
  const fromType = /^audio\/(?:x-)?([a-z0-9]+)/i.exec(file.type ?? "")?.[1]
  return fromType === "mpeg" ? "mp3" : (fromType ?? "wav").toLowerCase()
}

/** The languages of a model for the picker: its own list, minus the catch-all markers. */
export function pickableLanguages(languages: string[]): string[] {
  return languages.filter((l) => l !== "auto" && l !== "*")
}
