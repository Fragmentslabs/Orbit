import { useEffect, useSyncExternalStore } from "react"

/**
 * Provider logos come from the main process, which keeps them on disk (electron/lib/provider-logos.ts),
 * so a logo never depends on models.dev being reachable at the moment it is drawn. Here they are only
 * held in memory as data URLs, and the rows that show them subscribe to the ones they need.
 */
const logos = new Map<string, string>()
const requested = new Set<string>()
const listeners = new Set<() => void>()

function subscribe(onChange: () => void) {
  listeners.add(onChange)
  return () => {
    listeners.delete(onChange)
  }
}

function load(id: string) {
  if (requested.has(id) || !window.ipcRenderer) return
  requested.add(id)
  void (window.ipcRenderer.invoke("provider-logos:get", id) as Promise<string | null>)
    .then((svg) => {
      if (!svg) {
        // Not available now (offline, first run): a later render asks again.
        requested.delete(id)
        return
      }
      logos.set(id, `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`)
      for (const l of listeners) l()
    })
    .catch(() => requested.delete(id))
}

/** The logo as a data URL, or `undefined` until the main process has it. */
export function useProviderLogoSrc(id: string): string | undefined {
  const src = useSyncExternalStore(subscribe, () => logos.get(id))
  useEffect(() => {
    if (!src) load(id)
  }, [id, src])
  return src
}
