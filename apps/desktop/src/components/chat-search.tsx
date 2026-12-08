import { useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { FileCode, MessageSquare } from "lucide-react"

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import {
  Dialog,
  DialogContent,
} from "@/components/ui/dialog"
import { peersApi, searchApi, type SearchHit } from "@/src/lib/ipc"
import { useSessionStore } from "@/src/stores/session-store"
import { usePeersStore } from "@/src/stores/peers-store"
import { remoteSessionId } from "@shared/peers"
import { useWorkspace } from "@/lib/workspace-context"
import { Truncate } from "@/components/ui/truncated-text"

export function ChatSearch({ open, onOpenChange }: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const [query, setQuery] = useState("")
  const [results, setResults] = useState<SearchHit[]>([])
  const [loading, setLoading] = useState(false)
  const { setMode, setView } = useWorkspace()
  // On a paired desktop the search runs over there (it needs `control`; without it, only titles are matched).
  const env = usePeersStore((s) => s.env)
  const canControl = usePeersStore((s) => s.snapshot?.peers.find((p) => p.peerId === s.env)?.grants.control === true)

  useEffect(() => {
    if (!open) {
      setQuery("")
      setResults([])
      return
    }
  }, [open])

  useEffect(() => {
    const q = query.trim()
    if (!q) {
      setResults([])
      setLoading(false)
      return
    }
    setLoading(true)
    const timer = setTimeout(async () => {
      try {
        if (env === "local") {
          setResults(await searchApi.sessions(q))
        } else if (canControl) {
          const hits = await peersApi.request<SearchHit[]>(env, { type: "sessions:search", query: q })
          setResults((hits ?? []).map((h) => ({ ...h, sessionId: remoteSessionId(env, h.sessionId) })))
        } else {
          const needle = q.toLowerCase()
          const sessions = usePeersStore.getState().sessionsByPeer[env] ?? []
          setResults(
            sessions
              .filter((s) => s.title.toLowerCase().includes(needle))
              .map((s) => ({ sessionId: s.id, sessionTitle: s.title, mode: s.mode, updatedAt: s.updatedAt, snippet: s.title }) as SearchHit),
          )
        }
      } finally {
        setLoading(false)
      }
    }, 200)
    return () => clearTimeout(timer)
  }, [query, env, canControl])

  const grouped = useMemo(() => {
    const map = new Map<string, { title: string; mode: string; hits: SearchHit[] }>()
    for (const r of results) {
      let group = map.get(r.sessionId)
      if (!group) {
        group = { title: r.sessionTitle, mode: r.mode, hits: [] }
        map.set(r.sessionId, group)
      }
      group.hits.push(r)
    }
    return [...map.entries()]
  }, [results])

  function handleSelect(hit: SearchHit) {
    setMode(hit.mode as "chat" | "code")
    if (env !== "local") {
      setView("chat")
      usePeersStore.getState().openSession(hit.sessionId)
    } else {
      useSessionStore.getState().selectSession(hit.mode as "chat" | "code", hit.sessionId)
    }
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="top-[18%] max-w-lg translate-y-0 overflow-hidden rounded-xl! p-0!"
        showCloseButton={false}
      >
        <Command shouldFilter={false}>
          <CommandInput
            placeholder={t("search.placeholder")}
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            {loading && query.trim() && (
              <div className="flex items-center justify-center py-6">
                <div className="size-4 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-muted-foreground" />
              </div>
            )}
            {!loading && query.trim() && results.length === 0 && (
              <CommandEmpty>{t("search.empty")}</CommandEmpty>
            )}
            {!loading &&
              grouped.map(([sessionId, group]) => (
                <CommandGroup key={sessionId} heading={group.title}>
                  {group.hits.map((hit, i) => (
                    <CommandItem key={`${sessionId}-${i}`} onSelect={() => handleSelect(hit)}>
                      {hit.mode === "code" ? (
                        <FileCode className="size-3.5 shrink-0 text-muted-foreground" />
                      ) : (
                        <MessageSquare className="size-3.5 shrink-0 text-muted-foreground" />
                      )}
                      <Truncate text={hit.snippet}>
                        <span className="truncate">{hit.snippet}</span>
                      </Truncate>
                    </CommandItem>
                  ))}
                </CommandGroup>
              ))}
            {!query.trim() && (
              <div className="px-2.5 py-6 text-center text-xs text-muted-foreground">
                {t("search.hint")}
              </div>
            )}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
