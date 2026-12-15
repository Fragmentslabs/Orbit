import { useCallback, useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import {
  ArrowLeft,
  Brain,
  History,
  MessagesSquare,
  Eraser,
  FolderGit2,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Puzzle,
  Trash2,
  type LucideIcon,
} from "lucide-react"
import { STORAGE_CATEGORIES, type StorageCategoryId, type StorageItem, type StorageListing } from "@shared/storage-usage"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/alert-dialog"
import { SettingNotice, SettingsPage, SettingsSection } from "@/src/components/settings-row"
import { storageUsageApi } from "@/src/lib/ipc"
import { useSessionStore } from "@/src/stores/session-store"
import { formatBytes } from "@/src/lib/storage-format"
import { cn } from "@/lib/utils"

type Listings = Partial<Record<StorageCategoryId, StorageListing>>
type T = (key: string, options?: Record<string, unknown>) => string

const META: Record<StorageCategoryId, { icon: LucideIcon; bar: string }> = {
  worktrees: { icon: FolderGit2, bar: "bg-sky-500" },
  models: { icon: Brain, bar: "bg-violet-500" },
  media: { icon: ImageIcon, bar: "bg-emerald-500" },
  snapshots: { icon: History, bar: "bg-orange-500" },
  chats: { icon: MessagesSquare, bar: "bg-teal-500" },
  fragments: { icon: Puzzle, bar: "bg-rose-500" },
  cache: { icon: Eraser, bar: "bg-amber-500" },
}

/** Rows shown per group before "show more": media can hold thousands of files. */
const PAGE = 50

export function StoragePanel() {
  const { t } = useTranslation()
  const [listings, setListings] = useState<Listings>({})
  const [loading, setLoading] = useState<Set<StorageCategoryId>>(new Set())
  const [open, setOpen] = useState<StorageCategoryId | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [working, setWorking] = useState(false)
  const [confirming, setConfirming] = useState<StorageItem[] | null>(null)
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null)

  const load = useCallback(
    async (category: StorageCategoryId) => {
      setLoading((s) => new Set(s).add(category))
      try {
        const listing = await storageUsageApi.list(category)
        setListings((l) => ({ ...l, [category]: listing }))
      } catch (e) {
        setMessage({ tone: "error", text: t("storage.loadError", { message: (e as Error).message }) })
      } finally {
        setLoading((s) => {
          const next = new Set(s)
          next.delete(category)
          return next
        })
      }
    },
    [t],
  )

  // Each category is measured on its own: a slow one must not hold up the others.
  useEffect(() => {
    for (const id of STORAGE_CATEGORIES) void load(id)
  }, [load])

  const remove = async (category: StorageCategoryId, items: StorageItem[]) => {
    setWorking(true)
    setMessage(null)
    try {
      // Chats are deleted by the session store, which also unlinks their media, folder and worktree.
      const result =
        category === "chats"
          ? await removeChats(items)
          : await storageUsageApi.remove(category, items.map((i) => i.id))
      setSelected(new Set())
      setMessage(
        result.failed.length > 0
          ? { tone: "error", text: t("storage.removeFailed", { count: result.failed.length, message: result.failed[0].message }) }
          : { tone: "success", text: t("storage.freed", { size: formatBytes(result.freed) }) },
      )
    } catch (e) {
      setMessage({ tone: "error", text: (e as Error).message })
    } finally {
      setWorking(false)
      void load(category)
    }
  }

  // Regenerable data clears with no question; anything else asks first.
  const request = (category: StorageCategoryId, items: StorageItem[]) => {
    if (items.length === 0) return
    if (items.every((i) => i.safety === "regenerable")) void remove(category, items)
    else setConfirming(items)
  }

  const total = STORAGE_CATEGORIES.reduce((sum, id) => sum + (listings[id]?.total ?? 0), 0)

  return (
    <SettingsPage>
      {open ? (
        <Detail
          category={open}
          listing={listings[open]}
          loading={loading.has(open)}
          selected={selected}
          working={working}
          onSelect={setSelected}
          onBack={() => {
            setOpen(null)
            setSelected(new Set())
          }}
          onRemove={(items) => request(open, items)}
          t={t}
        />
      ) : (
        <Overview
          listings={listings}
          loading={loading}
          total={total}
          onOpen={(id) => {
            setMessage(null)
            setOpen(id)
          }}
          t={t}
        />
      )}

      {message && <SettingNotice tone={message.tone}>{message.text}</SettingNotice>}

      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(value) => !value && setConfirming(null)}
        title={confirming ? t("storage.confirm.title", { count: confirming.length }) : ""}
        description={confirming ? confirmText(confirming, t) : undefined}
        confirmLabel={t("storage.remove")}
        cancelLabel={t("common.cancel")}
        destructive
        onConfirm={() => {
          if (confirming && open) void remove(open, confirming)
          setConfirming(null)
        }}
      />
    </SettingsPage>
  )
}

function Overview({
  listings,
  loading,
  total,
  onOpen,
  t,
}: {
  listings: Listings
  loading: Set<StorageCategoryId>
  total: number
  onOpen: (id: StorageCategoryId) => void
  t: T
}) {
  return (
    <>
      <SettingsSection title={t("storage.usage.title")}>
        <div className="space-y-2 rounded-lg border border-border p-3">
          <div className="flex items-baseline justify-between">
            <span className="text-sm font-medium">{formatBytes(total)}</span>
            {loading.size > 0 && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
          </div>
          <div className="flex h-2 overflow-hidden rounded-full bg-muted">
            {total > 0 &&
              STORAGE_CATEGORIES.map((id) => {
                const size = listings[id]?.total ?? 0
                return size > 0 ? <div key={id} className={cn("h-full", META[id].bar)} style={{ width: `${(size / total) * 100}%` }} /> : null
              })}
          </div>
        </div>
      </SettingsSection>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {STORAGE_CATEGORIES.map((id) => {
          const { icon: Icon, bar } = META[id]
          const listing = listings[id]
          return (
            <button
              key={id}
              type="button"
              onClick={() => onOpen(id)}
              className="flex flex-col gap-2 rounded-lg border border-border p-3 text-left transition-colors hover:bg-accent/50"
            >
              <div className="flex items-center gap-2">
                <span className={cn("flex size-7 items-center justify-center rounded-md text-white", bar)}>
                  <Icon className="size-4" />
                </span>
                <span className="text-xs font-medium">{t(`storage.category.${id}`)}</span>
                {loading.has(id) && <Loader2 className="ml-auto size-3.5 animate-spin text-muted-foreground" />}
              </div>
              <div className="flex items-baseline justify-between">
                <span className="text-base font-semibold tabular-nums">{listing ? formatBytes(listing.total) : "…"}</span>
                {listing && <span className="text-[11px] text-muted-foreground">{t("storage.items", { count: listing.items.length })}</span>}
              </div>
              <p className="text-[11px] leading-tight text-muted-foreground">{t(`storage.${id}.summary`)}</p>
            </button>
          )
        })}
      </div>
    </>
  )
}

function Detail({
  category,
  listing,
  loading,
  selected,
  working,
  onSelect,
  onBack,
  onRemove,
  t,
}: {
  category: StorageCategoryId
  listing: StorageListing | undefined
  loading: boolean
  selected: Set<string>
  working: boolean
  onSelect: (next: Set<string>) => void
  onBack: () => void
  onRemove: (items: StorageItem[]) => void
  t: T
}) {
  const items = useMemo(() => listing?.items ?? [], [listing])
  const groups = useMemo(() => {
    const map = new Map<string, StorageItem[]>()
    for (const item of items) {
      const key = item.group ?? ""
      map.set(key, [...(map.get(key) ?? []), item])
    }
    return [...map.entries()].map(([group, rows]) => [group, [...rows].sort((a, b) => b.size - a.size)] as const)
  }, [items])
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const chosen = items.filter((i) => selected.has(i.id))
  const regenerable = items.length > 0 && items.every((i) => i.safety === "regenerable")
  const safeToSelect = items.filter((i) => i.safety !== "destructive")

  const toggle = (id: string) => {
    const next = new Set(selected)
    if (!next.delete(id)) next.add(id)
    onSelect(next)
  }

  return (
    <>
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="size-3.5" />
          {t("storage.back")}
        </Button>
        <h2 className="text-sm font-medium">{t(`storage.category.${category}`)}</h2>
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">
          {listing ? formatBytes(listing.total) : ""}
          {loading && <Loader2 className="ml-2 inline size-3.5 animate-spin" />}
        </span>
      </div>
      <p className="text-[11px] leading-tight text-muted-foreground">{t(`storage.${category}.description`)}</p>

      {listing && items.length === 0 && <p className="text-[11px] text-muted-foreground">{t("storage.empty")}</p>}

      {groups.map(([group, rows]) => {
        const shown = expanded.has(group) ? rows : rows.slice(0, PAGE)
        const title = group
          ? `${t(`storage.group.${group}`, { defaultValue: group })} · ${formatBytes(rows.reduce((s, r) => s + r.size, 0))}`
          : undefined
        return (
          <SettingsSection key={group} title={title}>
            {shown.map((item) => (
              <Row
                key={item.id}
                category={category}
                item={item}
                checked={selected.has(item.id)}
                onToggle={() => toggle(item.id)}
                onRemove={() => onRemove([item])}
                working={working}
                regenerable={regenerable}
                t={t}
              />
            ))}
            {rows.length > shown.length && (
              <Button variant="ghost" size="sm" onClick={() => setExpanded(new Set(expanded).add(group))}>
                {t("storage.showMore", { count: rows.length - shown.length })}
              </Button>
            )}
          </SettingsSection>
        )
      })}

      {!regenerable && items.length > 0 && (
        <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 rounded-lg border bg-background/95 p-2 backdrop-blur">
          <Button variant="ghost" size="sm" onClick={() => onSelect(new Set(safeToSelect.map((i) => i.id)))}>
            {t("storage.selectSafe")}
          </Button>
          {chosen.length > 0 && (
            <Button variant="ghost" size="sm" onClick={() => onSelect(new Set())}>
              {t("storage.clearSelection")}
            </Button>
          )}
          <Button size="sm" variant="destructive" disabled={chosen.length === 0 || working} onClick={() => onRemove(chosen)}>
            {working && <Loader2 className="size-3.5 animate-spin" />}
            {t("storage.removeSelected", { count: chosen.length, size: formatBytes(chosen.reduce((s, i) => s + i.size, 0)) })}
          </Button>
        </div>
      )}
    </>
  )
}

function Row({
  category,
  item,
  checked,
  onToggle,
  onRemove,
  working,
  regenerable,
  t,
}: {
  category: StorageCategoryId
  item: StorageItem
  checked: boolean
  onToggle: () => void
  onRemove: () => void
  working: boolean
  regenerable: boolean
  t: T
}) {
  const title = category === "cache" ? t(`storage.cache.${item.id}`) : item.name
  const description = category === "cache" ? t(`storage.cache.${item.id}Hint`) : describe(item, t)
  return (
    <div className="flex items-center gap-3 rounded-lg border border-border p-3">
      {!regenerable && <input type="checkbox" checked={checked} onChange={onToggle} className="size-3.5 shrink-0 accent-primary" aria-label={title} />}
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-medium">{title}</p>
        {description && <p className="truncate text-[11px] leading-tight text-muted-foreground">{description}</p>}
      </div>
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{formatBytes(item.size)}</span>
      {item.path && (
        <Button
          variant="ghost"
          size="icon"
          className="size-7 shrink-0"
          title={t("storage.reveal")}
          onClick={() => void window.ipcRenderer.invoke("shell:showItemInFolder", item.path)}
        >
          <FolderOpen className="size-3.5" />
        </Button>
      )}
      <Button
        variant="outline"
        size={regenerable ? "sm" : "icon"}
        className={regenerable ? "shrink-0" : "size-7 shrink-0"}
        disabled={working || item.size === 0}
        title={t("storage.remove")}
        onClick={onRemove}
      >
        {regenerable ? t("storage.clear") : <Trash2 className="size-3.5" />}
      </Button>
    </div>
  )
}

async function removeChats(items: StorageItem[]) {
  try {
    await useSessionStore.getState().deleteSessions(items.map((i) => i.id))
    return { removed: items.map((i) => i.id), failed: [], freed: items.reduce((s, i) => s + i.size, 0) }
  } catch (e) {
    return { removed: [], failed: items.map((i) => ({ id: i.id, message: (e as Error).message })), freed: 0 }
  }
}

function describe(item: StorageItem, t: T): string {
  const parts: string[] = []
  if (item.orphan) parts.push(t("storage.orphan"))
  else if (item.detail) parts.push(item.detail)
  if (item.unsaved) parts.push(t("storage.worktrees.unsaved", { changes: item.unsaved.changes, ahead: item.unsaved.ahead }))
  if (item.modifiedAt) parts.push(new Date(item.modifiedAt).toLocaleDateString())
  return parts.join(" · ")
}

function confirmText(items: StorageItem[], t: T): string {
  const risky = items.filter((i) => i.unsaved)
  const base = t("storage.confirm.body", { size: formatBytes(items.reduce((s, i) => s + i.size, 0)) })
  if (risky.length === 0) return base
  const changes = risky.reduce((s, i) => s + (i.unsaved?.changes ?? 0), 0)
  const ahead = risky.reduce((s, i) => s + (i.unsaved?.ahead ?? 0), 0)
  return `${base} ${t("storage.confirm.unsaved", { changes, ahead })}`
}
