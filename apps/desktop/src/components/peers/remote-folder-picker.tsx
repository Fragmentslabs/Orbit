import { useCallback, useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { ArrowUp, Clock, Folder, HardDrive, Home, Loader2 } from "lucide-react"
import type { ListDirsResponse } from "@shared/companion"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { peersApi } from "@/src/lib/ipc"
import { loadRemoteRecentFolders, rememberRemoteFolder } from "@/src/lib/remote-recent-folders"
import { cn } from "@/lib/utils"

const baseName = (path: string) => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path

/**
 * Picks a folder ON THE OTHER DESKTOP: the code chat that starts there works in one of its
 * own folders, and the native folder dialog of this machine would only show ours.
 *
 * Same idea as the native dialog: places on the left (home, drives, recents of that machine),
 * an editable path on top, a filter and the list of folders. One click opens a folder, the
 * button takes the one on screen.
 */
export function RemoteFolderPicker({ peerId, peerName, initial, open, onOpenChange, onPick }: {
  peerId: string
  peerName: string
  initial?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onPick: (path: string) => void
}) {
  const { t } = useTranslation()
  const [listing, setListing] = useState<ListDirsResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pathText, setPathText] = useState("")
  const [filter, setFilter] = useState("")
  const [hidden, setHidden] = useState(false)
  const [recent, setRecent] = useState<string[]>([])
  // The shortcuts come with every listing; keep the last ones so they survive a failed navigation.
  const [home, setHome] = useState<string | undefined>()
  const [roots, setRoots] = useState<{ name: string; path: string }[]>([])

  const go = useCallback(
    async (path?: string, showHidden = hidden) => {
      setLoading(true)
      setError(null)
      try {
        const next = await peersApi.request<ListDirsResponse>(peerId, {
          type: "fs:list-dirs",
          ...(path ? { path } : {}),
          ...(showHidden ? { hidden: true } : {}),
        })
        setListing(next)
        setPathText(next.path)
        setFilter("")
        if (next.home) setHome(next.home)
        if (next.roots) setRoots(next.roots)
      } catch (err) {
        setError((err as Error).message)
      } finally {
        setLoading(false)
      }
    },
    [peerId, hidden],
  )

  useEffect(() => {
    if (!open) return
    setRecent(loadRemoteRecentFolders(peerId))
    void go(initial)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const dirs = useMemo(() => {
    const needle = filter.trim().toLowerCase()
    const all = listing?.dirs ?? []
    return needle ? all.filter((d) => d.name.toLowerCase().includes(needle)) : all
  }, [listing, filter])

  const place = (key: string, icon: React.ReactNode, label: string, path: string) => (
    <button
      key={key}
      type="button"
      title={path}
      onClick={() => void go(path)}
      className={cn(
        "flex items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-muted",
        listing?.path === path && "bg-muted font-medium",
      )}
    >
      {icon}
      <span className="truncate">{label}</span>
    </button>
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t("peers.remote.pickFolder", { name: peerName })}</DialogTitle>
        </DialogHeader>

        <div className="flex items-center gap-2">
          <Button variant="ghost" size="icon-sm" disabled={!listing?.parent || loading} onClick={() => listing?.parent && void go(listing.parent)}>
            <ArrowUp className="size-4" />
          </Button>
          <Input
            value={pathText}
            spellCheck={false}
            aria-label={t("peers.remote.folderPath", { name: peerName })}
            className="h-8 flex-1 font-mono text-xs"
            onChange={(e) => setPathText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && pathText.trim()) void go(pathText.trim())
            }}
          />
        </div>

        <div className="flex h-72 gap-2">
          <div className="flex w-40 shrink-0 flex-col gap-0.5 overflow-y-auto border-r pr-2">
            {recent.length ? (
              <>
                <p className="px-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{t("peers.remote.folderRecent")}</p>
                {recent.map((p) => place(`recent:${p}`, <Clock className="size-3.5 shrink-0 text-muted-foreground" />, baseName(p), p))}
              </>
            ) : null}
            {home ? <div className={recent.length ? "mt-2" : undefined}>{place("home", <Home className="size-3.5 shrink-0 text-muted-foreground" />, t("peers.remote.folderHome"), home)}</div> : null}
            {roots.length ? (
              <>
                <p className="mt-2 px-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{t("peers.remote.folderPlaces")}</p>
                {roots.map((r) => place(`root:${r.path}`, <HardDrive className="size-3.5 shrink-0 text-muted-foreground" />, r.name, r.path))}
              </>
            ) : null}
          </div>

          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Input
              value={filter}
              placeholder={t("peers.remote.folderFilter")}
              className="h-8 text-xs"
              onChange={(e) => setFilter(e.target.value)}
            />
            <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto rounded-md border p-1">
              {loading ? (
                <div className="flex flex-1 items-center justify-center">
                  <Loader2 className="size-4 animate-spin text-muted-foreground" />
                </div>
              ) : error ? (
                <p className="p-3 text-xs text-destructive">{error}</p>
              ) : listing && listing.dirs.length === 0 ? (
                <p className="p-3 text-xs text-muted-foreground">{t("peers.files.empty")}</p>
              ) : dirs.length === 0 ? (
                <p className="p-3 text-xs text-muted-foreground">{t("peers.remote.folderNoMatch")}</p>
              ) : (
                dirs.map((dir) => (
                  <button
                    key={dir.path}
                    type="button"
                    onClick={() => void go(dir.path)}
                    className="flex items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-muted"
                  >
                    <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate">{dir.name}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>

        <DialogFooter className="items-center sm:justify-between">
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <Switch
              checked={hidden}
              onCheckedChange={(value) => {
                setHidden(value)
                void go(listing?.path, value)
              }}
            />
            {t("peers.remote.folderHidden")}
          </label>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              disabled={!listing}
              onClick={() => {
                if (listing) {
                  rememberRemoteFolder(peerId, listing.path)
                  onPick(listing.path)
                }
                onOpenChange(false)
              }}
            >
              {t("peers.remote.useFolder")}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
