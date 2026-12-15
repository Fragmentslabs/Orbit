import { useEffect, useState } from "react"
import { soundApi } from "@/src/lib/sound-ipc"

/** Blob URLs of the recordings already read, so playing one twice does not read the WAV again. */
const urls = new Map<string, string>()
const MAX_CACHED = 40

export async function soundUrl(id: string): Promise<string> {
  const cached = urls.get(id)
  if (cached) return cached
  const bytes = await soundApi.read(id)
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "audio/wav" }))
  urls.set(id, url)
  if (urls.size > MAX_CACHED) {
    const oldest = urls.keys().next().value as string
    URL.revokeObjectURL(urls.get(oldest)!)
    urls.delete(oldest)
  }
  return url
}

/** The playable URL of a recording, read only when `wanted` turns true (the first click on play). */
export function useSoundUrl(id: string, wanted: boolean): string | null {
  const [url, setUrl] = useState<string | null>(urls.get(id) ?? null)
  useEffect(() => {
    if (!wanted) return
    let alive = true
    soundUrl(id).then((u) => alive && setUrl(u), () => alive && setUrl(null))
    return () => {
      alive = false
    }
  }, [id, wanted])
  return url
}

export function forgetSoundUrl(id: string): void {
  const url = urls.get(id)
  if (url) URL.revokeObjectURL(url)
  urls.delete(id)
}
