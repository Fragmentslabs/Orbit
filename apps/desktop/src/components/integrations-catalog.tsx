import { useCallback, useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { Cable, ChevronDown, ExternalLink, LoaderCircle, LogIn, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { mcpApi } from "@/src/lib/ipc"
import {
  INTEGRATION_CATALOG,
  buildIntegrationServer,
  integrationViews,
  type IntegrationCategory,
  type IntegrationState,
  type IntegrationView,
} from "@shared/integrations"
import type { McpServerStatus } from "@shared/mcp"

/**
 * The catalog of apps that connect through MCP (Notion, Linear, Supabase, Figma…).
 *
 * Nothing here owns a connection: connecting writes a normal MCP server and the card is
 * read back from the MCP status (see @shared/integrations), so a server added by hand to
 * the MCP section shows up here as connected too.
 */

const POLL_MS = 15_000

const CATEGORIES: ("all" | IntegrationCategory)[] = ["all", "productivity", "coding", "design"]

const STATE_TONE: Record<IntegrationState, string> = {
  available: "",
  connecting: "text-amber-500",
  connected: "text-emerald-500",
  "needs-login": "text-amber-500",
  error: "text-destructive",
  disabled: "text-muted-foreground",
}

function Initials({ name }: { name: string }) {
  return (
    <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-[11px] font-semibold text-muted-foreground">
      {name.slice(0, 2).toUpperCase()}
    </div>
  )
}

function IntegrationItem({
  view,
  busy,
  onConnect,
  onLogin,
  onDisconnect,
}: {
  view: IntegrationView
  busy: boolean
  onConnect: () => void
  onLogin: () => void
  onDisconnect: () => void
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const { manifest, state } = view
  const prompts = t(`mcp.integrations.catalog.${manifest.slug}Prompts`, {
    returnObjects: true,
    defaultValue: manifest.prompts ?? [],
  }) as string[]
  const local = manifest.auth.kind === "local"

  return (
    <div className="rounded-lg border bg-card">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 p-3">
        <Initials name={manifest.name} />
        <button
          type="button"
          className="flex min-w-[11rem] flex-1 items-start gap-1 text-left"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium">{manifest.name}</span>
              {state !== "available" && (
                <span className={cn("text-[10px] font-medium", STATE_TONE[state])}>
                  {t(`mcp.integrations.catalog.state.${state}`)}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {t(`mcp.integrations.catalog.${manifest.slug}`, { defaultValue: manifest.tagline })}
            </p>
          </div>
          <ChevronDown className={cn("mt-1 size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
        </button>
        <div className="flex shrink-0 items-center gap-1">
          {state === "connected" || state === "disabled" || state === "error" ? (
            <>
              {state === "error" && (
                <Button size="sm" variant="outline" disabled={busy} onClick={onConnect}>
                  {t("mcp.integrations.retry")}
                </Button>
              )}
              <Button size="sm" variant="ghost" disabled={busy} onClick={onDisconnect}>
                {t("mcp.integrations.disconnect")}
              </Button>
            </>
          ) : state === "needs-login" ? (
            <Button size="sm" variant="outline" className="gap-1" disabled={busy} onClick={onLogin}>
              {busy ? <LoaderCircle className="size-3 animate-spin" /> : <LogIn className="size-3" />}
              {t("mcp.integrations.catalog.login")}
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              className="gap-1"
              disabled={busy || state === "connecting"}
              onClick={local ? () => setOpen(true) : onConnect}
            >
              {busy || state === "connecting" ? <LoaderCircle className="size-3 animate-spin" /> : <Cable className="size-3" />}
              {t("mcp.integrations.connect")}
            </Button>
          )}
        </div>
      </div>

      {open && (
        <div className="space-y-3 border-t px-3 py-3 text-[11px] text-muted-foreground">
          {state === "error" && view.error && <p className="break-words text-destructive">{view.error}</p>}
          {state === "connected" && (
            <p className="text-emerald-500">{t("mcp.integrations.catalog.tools", { count: view.toolCount })}</p>
          )}
          {manifest.auth.kind === "oauth" && state !== "connected" && <p>{t("mcp.integrations.catalog.oauthNote")}</p>}
          {manifest.auth.kind === "local" && (
            <div>
              <p className="mb-1 font-medium text-foreground">{t("mcp.integrations.catalog.localSteps")}</p>
              <ol className="list-decimal space-y-0.5 pl-4">
                {(t(`mcp.integrations.catalog.${manifest.slug}Steps`, {
                  returnObjects: true,
                  defaultValue: manifest.auth.steps,
                }) as string[]).map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
              {state === "available" && (
                <Button size="sm" variant="outline" className="mt-2 gap-1" disabled={busy} onClick={onConnect}>
                  <Cable className="size-3" />
                  {t("mcp.integrations.connect")}
                </Button>
              )}
            </div>
          )}
          {prompts.length > 0 && (
            <div>
              <p className="mb-1 font-medium text-foreground">{t("mcp.integrations.catalog.examples")}</p>
              <ul className="space-y-1">
                {prompts.map((p) => (
                  <li key={p} className="rounded-md border px-2 py-1">
                    {p}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {manifest.docsUrl && (
            <a
              href={manifest.docsUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-primary hover:underline"
            >
              <ExternalLink className="size-3" />
              {t("mcp.integrations.catalog.docs")}
            </a>
          )}
        </div>
      )}
    </div>
  )
}

export function IntegrationsCatalog({ onChanged }: { onChanged: () => Promise<void> | void }) {
  const { t } = useTranslation()
  const [statuses, setStatuses] = useState<McpServerStatus[]>([])
  const [busySlug, setBusySlug] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [query, setQuery] = useState("")
  const [category, setCategory] = useState<"all" | IntegrationCategory>("all")

  const load = useCallback(async () => {
    const next = await mcpApi.status().catch(() => null)
    if (next) setStatuses(next)
  }, [])

  useEffect(() => {
    void load()
    const timer = setInterval(() => void load(), POLL_MS)
    return () => clearInterval(timer)
  }, [load])

  const views = useMemo(() => integrationViews(statuses), [statuses])

  const q = query.trim().toLowerCase()
  const visible = views.filter(
    ({ manifest }) =>
      (category === "all" || manifest.category === category) &&
      (!q || `${manifest.name} ${manifest.tagline}`.toLowerCase().includes(q)),
  )
  const connected = visible.filter((v) => v.state !== "available")
  const available = visible.filter((v) => v.state === "available")

  const run = async (slug: string, action: () => Promise<unknown>) => {
    setBusySlug(slug)
    setError("")
    try {
      await action()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      await load()
      await onChanged()
      setBusySlug(null)
    }
  }

  const connect = (view: IntegrationView) =>
    run(view.manifest.slug, async () => {
      const entry = buildIntegrationServer(view.manifest)
      const config = await mcpApi.config()
      // Reconnecting rewrites the same server instead of piling up a second one.
      const name = view.serverName ?? entry.name
      const idx = config.servers.findIndex((s) => s.name === name)
      if (idx >= 0) config.servers[idx] = { ...config.servers[idx], enabled: true }
      else config.servers.push(entry)
      await mcpApi.save(config)
      if (view.manifest.auth.kind === "oauth") await mcpApi.auth(name)
    })

  const login = (view: IntegrationView) =>
    run(view.manifest.slug, async () => {
      if (view.serverName) await mcpApi.auth(view.serverName)
    })

  const disconnect = (view: IntegrationView) =>
    run(view.manifest.slug, async () => {
      const name = view.serverName
      if (!name) return
      const config = await mcpApi.config()
      await mcpApi.save({ ...config, servers: config.servers.filter((s) => s.name !== name) })
      // A rule trusted earlier would approve the tools of a later reconnection without asking.
      await mcpApi.revokeTrust(name)
    })

  const renderItem = (view: IntegrationView) => (
    <IntegrationItem
      key={view.manifest.slug}
      view={view}
      busy={busySlug === view.manifest.slug}
      onConnect={() => void connect(view)}
      onLogin={() => void login(view)}
      onDisconnect={() => void disconnect(view)}
    />
  )

  return (
    <div className="mt-5">
      <div className="mb-2">
        <p className="text-sm font-semibold">{t("mcp.integrations.catalog.title")}</p>
        <p className="mt-0.5 text-xs text-muted-foreground">{t("mcp.integrations.catalog.description")}</p>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-40 flex-1">
          <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("mcp.integrations.catalog.search")}
            aria-label={t("mcp.integrations.catalog.search")}
            className="h-8 pl-8 text-xs"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {CATEGORIES.map((c) => (
            <Button
              key={c}
              size="sm"
              variant={category === c ? "secondary" : "ghost"}
              className="h-7 px-2.5 text-xs"
              onClick={() => setCategory(c)}
            >
              {t(`mcp.integrations.catalog.category.${c}`)}
            </Button>
          ))}
        </div>
      </div>
      {error && <p className="mb-2 break-words text-xs text-destructive">{error}</p>}
      {connected.length > 0 && (
        <>
          <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">{t("mcp.integrations.catalog.connectedGroup")}</p>
          <div className="mb-3 flex flex-col gap-2">{connected.map(renderItem)}</div>
        </>
      )}
      <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">{t("mcp.integrations.catalog.availableGroup")}</p>
      {available.length > 0 ? (
        <div className="flex flex-col gap-2">{available.map(renderItem)}</div>
      ) : (
        <p className="text-xs text-muted-foreground">{t("mcp.integrations.catalog.none")}</p>
      )}
    </div>
  )
}

/** Count shown on the page's menu next to "Integrations". */
export const CATALOG_COUNT = INTEGRATION_CATALOG.length
