import { useEffect, useState } from "react"
import { imageApi } from "@/src/lib/image-ipc"

/** Blob URLs of the images already read, so scrolling the grid does not re-read the PNGs. */
const urls = new Map<string, string>()
const pending = new Map<string, Promise<string>>()
const MAX_CACHED = 200

function load(id: string): Promise<string> {
  const cached = urls.get(id)
  if (cached) return Promise.resolve(cached)
  let job = pending.get(id)
  if (!job) {
    job = imageApi
      .read(id)
      .then((bytes) => {
        const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "image/png" }))
        urls.set(id, url)
        if (urls.size > MAX_CACHED) {
          const oldest = urls.keys().next().value as string
          URL.revokeObjectURL(urls.get(oldest)!)
          urls.delete(oldest)
        }
        return url
      })
      .finally(() => pending.delete(id))
    pending.set(id, job)
  }
  return job
}

/** The displayable URL of a library image (null while it loads or if it cannot be read). */
export function useImageUrl(id: string | null): string | null {
  const [url, setUrl] = useState<string | null>(id ? (urls.get(id) ?? null) : null)
  useEffect(() => {
    if (!id) return setUrl(null)
    let alive = true
    load(id).then((u) => alive && setUrl(u), () => alive && setUrl(null))
    return () => {
      alive = false
    }
  }, [id])
  return url
}

/** Drops the cached URL of a deleted image. */
export function forgetImageUrl(id: string): void {
  const url = urls.get(id)
  if (url) URL.revokeObjectURL(url)
  urls.delete(id)
}
