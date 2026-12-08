/**
 * Recent folders of ANOTHER desktop, one list per paired machine. The local list
 * (`orbit-recent-folders`) holds paths of this computer, which mean nothing there.
 */
const KEY = (peerId: string) => `orbit-recent-folders:${peerId}`
const MAX = 8

export function loadRemoteRecentFolders(peerId: string): string[] {
  try {
    const raw = localStorage.getItem(KEY(peerId))
    const list = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list.filter((p): p is string => typeof p === "string").slice(0, MAX) : []
  } catch {
    return []
  }
}

export function rememberRemoteFolder(peerId: string, path: string): void {
  try {
    const next = [path, ...loadRemoteRecentFolders(peerId).filter((p) => p !== path)].slice(0, MAX)
    localStorage.setItem(KEY(peerId), JSON.stringify(next))
  } catch {
    /* storage unavailable: the shortcut just does not persist */
  }
}
