import { useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import type { TFunction } from "i18next"
import {
  Blocks,
  Bot,
  Cable,
  ChevronDown,
  ExternalLink,
  FileUp,
  Folder,
  KeyRound,
  LoaderCircle,
  PenLine,
  Pencil,
  PlusIcon,
  RefreshCw,
  Search,
  Server,
  Sparkles,
  Trash2,
  Wand2,
  Webhook,
  X,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Switch } from "@/components/ui/switch"
import { Input } from "@/components/ui/input"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { cn } from "@/lib/utils"
import { fractaApi, hooksApi, mcpApi, nodaraApi, skillsApi } from "@/src/lib/ipc"
import { useStartCreationChat } from "@/src/hooks/use-creation-chat"
import { useStacked } from "@/src/hooks/use-stacked"
import { useToolsRemote } from "@/src/hooks/use-tools-remote"
import { CardMenu } from "@/src/components/card-menu"
import { CreateMenu } from "@/src/components/create-menu"
import { CATALOG_COUNT, IntegrationsCatalog } from "@/src/components/integrations-catalog"
import { HooksPanel } from "@/src/components/hooks-panel"
import { SpecialistsPanel } from "@/src/components/specialists/specialists-panel"
import { useAgents } from "@/src/stores/agents-store"
import { useToolsNavStore, type ToolsSection } from "@/src/stores/tools-nav-store"
import { AssistantMarkdown } from "@/src/components/messages/shared"
import { useSkillsStore } from "@/src/stores/skills-store"
import { LOCALE_PROMPT_NAME, useLocaleStore } from "@/src/stores/locale-store"
import { SkillRow } from "@/src/components/skill-row"
import { BUILTIN_PROFILES } from "@shared/agents"
import type { McpServerConfig, McpServerStatus } from "@shared/mcp"
import type { FractaStatus } from "@shared/fracta"
import type { NodaraStatus } from "@shared/nodara"
import type { Skill } from "@shared/skills"
import nodaraLogo from "@/src/assets/nodara-logo.png"
import fractaLogo from "@/src/assets/fracta-logo.png"
import { Hint } from "@/components/ui/hint"
import { Truncate } from "@/components/ui/truncated-text"

/** Regex of a valid slug: only lowercase letters, numbers and underscores */
const SLUG_REGEX = /^[a-z0-9_]+$/

/* ------------------------------------------------------------------ */
/*  Key-Value editor (env / headers)                                    */
/* ------------------------------------------------------------------ */

function KvEditor({ value, onChange, keyPlaceholder, valuePlaceholder }: {
  value: Record<string, string>
  onChange: (v: Record<string, string>) => void
  keyPlaceholder?: string
  valuePlaceholder?: string
}) {
  const { t } = useTranslation()
  const [items, setItems] = useState<Array<{ id: number; key: string; value: string }>>(() => [])
  const idRef = useRef(0)
  const valueJsonRef = useRef("")

  // Syncs from the parent only when the external value really changes
  // (not when we ourselves emit the change via onChange)
  useEffect(() => {
    const json = JSON.stringify(value)
    if (json === valueJsonRef.current) return
    valueJsonRef.current = json
    const fromParent = Object.entries(value)
    if (fromParent.length === 0) {
      setItems([{ id: ++idRef.current, key: "", value: "" }])
    } else {
      setItems(fromParent.map(([k, v]) => ({ id: ++idRef.current, key: k, value: v })))
    }
  }, [value])

  const emit = (next: Array<{ key: string; value: string }>) => {
    const result: Record<string, string> = {}
    for (const { key, value } of next) {
      if (key.trim() && value.trim()) result[key.trim()] = value
    }
    valueJsonRef.current = JSON.stringify(result)
    onChange(result)
  }

  const update = (index: number, field: "key" | "value", newVal: string) => {
    setItems((prev) => {
      const next = prev.map((item, i) => (i === index ? { ...item, [field]: newVal } : item))
      emit(next)
      return next
    })
  }

  const remove = (index: number) => {
    setItems((prev) => {
      const next = prev.filter((_, i) => i !== index)
      emit(next.length === 0 ? [{ key: "", value: "" }] : next)
      return next.length === 0 ? [{ id: ++idRef.current, key: "", value: "" }] : prev.filter((_, i) => i !== index)
    })
  }

  const add = () => {
    setItems((prev) => [...prev, { id: ++idRef.current, key: "", value: "" }])
  }

  return (
    <div className="flex flex-col gap-1">
      {items.map((item, index) => (
        <div key={item.id} className="flex items-center gap-1">
          <Input
            value={item.key}
            onChange={(e) => update(index, "key", e.target.value)}
            placeholder={keyPlaceholder ?? t("mcp.kv.key")}
            className="h-7 w-[140px] text-xs"
          />
          <Input
            value={item.value}
            onChange={(e) => update(index, "value", e.target.value)}
            placeholder={valuePlaceholder ?? t("mcp.kv.value")}
            className="h-7 flex-1 text-xs"
          />
          <Hint label={t("common.remove")}>
            <button
              type="button"
              onClick={() => remove(index)}
              className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          </Hint>
        </div>
      ))}
      <button
        type="button"
        onClick={add}
        className="flex h-7 items-center gap-1 rounded border border-dashed px-2 text-[11px] text-muted-foreground hover:border-solid hover:text-foreground"
      >
        <PlusIcon className="size-3" />
        {t("mcp.kv.add")}
      </button>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/*  Dialog: Add / Edit MCP Server                                      */
/* ------------------------------------------------------------------ */

function McpServerDialog({ open, onOpenChange, initial, draft }: {
  open: boolean
  onOpenChange: (v: boolean) => void
  initial?: McpServerConfig
  /** `initial` is a suggestion from "ask Orbit": it is a NEW server to review, not an edit. */
  draft?: boolean
}) {
  const { t } = useTranslation()
  const refresh = useSkillsStore((s) => s.refresh)
  const [name, setName] = useState(initial?.name ?? "")
  const [type, setType] = useState<"http" | "stdio">(initial?.type ?? "http")
  const [url, setUrl] = useState(initial?.url ?? "")
  const [command, setCommand] = useState(initial?.command ?? "")
  const [args, setArgs] = useState(initial?.args?.join(" ") ?? "")
  const [env, setEnv] = useState<Record<string, string>>(initial?.env ?? {})
  const [headers, setHeaders] = useState<Record<string, string>>(initial?.headers ?? {})
  const [cwd, setCwd] = useState(initial?.cwd ?? "")
  const [permissionMode, setPermissionMode] = useState<string>(initial?.permissionMode ?? "")
  const [autoReconnect, setAutoReconnect] = useState(initial?.autoReconnect ?? true)
  const [oauthClientId, setOauthClientId] = useState(initial?.oauth?.clientId ?? "")
  const [oauthClientSecret, setOauthClientSecret] = useState(initial?.oauth?.clientSecret ?? "")
  const [oauthScope, setOauthScope] = useState(initial?.oauth?.scope ?? "")
  const [oauthOpen, setOauthOpen] = useState(Boolean(initial?.oauth?.clientId || initial?.oauth?.scope))
  const [redirectUri, setRedirectUri] = useState("")
  const [saving, setSaving] = useState(false)

  // The loopback port is chosen at runtime; the user needs the exact
  // value to register the redirect_uri in the provider's OAuth app.
  const tools = useToolsRemote()
  useEffect(() => {
    if (!oauthOpen || redirectUri || !tools.oauth) return
    void mcpApi.oauthRedirect().then(setRedirectUri).catch(() => {})
  }, [oauthOpen, redirectUri, tools.oauth])

  useEffect(() => {
    if (open) {
      setName(initial?.name ?? "")
      setType(initial?.type ?? "http")
      setUrl(initial?.url ?? "")
      setCommand(initial?.command ?? "")
      setArgs(initial?.args?.join(" ") ?? "")
      setEnv(initial?.env ?? {})
      setHeaders(initial?.headers ?? {})
      setCwd(initial?.cwd ?? "")
      setPermissionMode(initial?.permissionMode ?? "")
      setAutoReconnect(initial?.autoReconnect ?? true)
      setOauthClientId(initial?.oauth?.clientId ?? "")
      setOauthClientSecret(initial?.oauth?.clientSecret ?? "")
      setOauthScope(initial?.oauth?.scope ?? "")
      setOauthOpen(Boolean(initial?.oauth?.clientId || initial?.oauth?.scope))
    }
  }, [open, initial])

  const pickCwd = async () => {
    try {
      const result = await window.ipcRenderer.invoke("select-folder")
      if (result) setCwd(result as string)
    } catch {
      // dialog cancelled or unavailable — keeps the current cwd
    }
  }

  const save = async () => {
    if (!name.trim()) return
    setSaving(true)
    const config = await mcpApi.config()
    const entry: McpServerConfig = {
      name: name.trim(),
      type,
      ...(type === "http" ? { url: url.trim() } : { command: command.trim(), args: args.trim() ? args.trim().split(/\s+/) : [] }),
      enabled: true,
    }
    const envClean: Record<string, string> = {}
    for (const [k, v] of Object.entries(env)) {
      if (k.trim() && v) envClean[k.trim()] = v
    }
    if (Object.keys(envClean).length > 0) entry.env = envClean
    const headersClean: Record<string, string> = {}
    for (const [k, v] of Object.entries(headers)) {
      if (k.trim() && v) headersClean[k.trim()] = v
    }
    if (Object.keys(headersClean).length > 0) entry.headers = headersClean
    if (cwd.trim()) entry.cwd = cwd.trim()
    if (permissionMode) entry.permissionMode = permissionMode as "ask" | "approve" | "full"
    if (autoReconnect !== true) entry.autoReconnect = false
    if (type === "http") {
      // clientName stays out of the UI on purpose: it is the name that appears on the
      // provider consent screen and must not pretend to be another app.
      const oauth: NonNullable<McpServerConfig["oauth"]> = {}
      if (oauthClientId.trim()) oauth.clientId = oauthClientId.trim()
      if (oauthClientSecret.trim()) oauth.clientSecret = oauthClientSecret.trim()
      if (oauthScope.trim()) oauth.scope = oauthScope.trim()
      if (initial?.oauth?.clientName) oauth.clientName = initial.oauth.clientName
      if (Object.keys(oauth).length > 0) entry.oauth = oauth
    }

    const idx = draft ? -1 : config.servers.findIndex((s) => s.name === initial?.name)
    if (idx >= 0) {
      config.servers[idx] = entry
    } else {
      config.servers.push(entry)
    }
    await mcpApi.save(config)
    // "Ask" has to actually ask: a rule trusted in the past approves the call
    // before the mode is ever consulted (electron/lib/permission/index.ts), so
    // going back to ask means giving the released rule back. The mode select is
    // the one control for a server, and it settles what was released too.
    if (entry.permissionMode === "ask") await mcpApi.revokeTrust(entry.name)
    await refresh()
    setSaving(false)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{initial && !draft ? t("mcp.servers.dialog.editTitle") : t("mcp.servers.dialog.addTitle")}</DialogTitle>
          <DialogDescription>
            {draft ? t("askOrbit.mcp.review") : t("mcp.servers.dialog.description")}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div>
            <p className="mb-1 text-xs font-medium">{t("mcp.servers.dialog.name")}</p>
            {/* Over there a rename would orphan the masked secrets, which are matched by name. */}
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("mcp.servers.dialog.namePlaceholder")}
              disabled={tools.remote && Boolean(initial) && !draft}
            />
            {tools.remote && <p className="mt-1 text-[10px] text-muted-foreground">{t("mcp.servers.dialog.remoteSecretsHint")}</p>}
          </div>
          <div>
            <p className="mb-1 text-xs font-medium">{t("mcp.servers.dialog.type")}</p>
            <Select value={type} onValueChange={(v) => setType(v as "http" | "stdio")}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="http">{t("mcp.servers.dialog.typeHttp")}</SelectItem>
                <SelectItem value="stdio">{t("mcp.servers.dialog.typeStdio")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {type === "http" ? (
            <>
              <div>
                <p className="mb-1 text-xs font-medium">{t("mcp.servers.dialog.url")}</p>
                <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://mcp.exa.ai/mcp" />
              </div>
              <div>
                <p className="mb-1 text-xs font-medium">{t("mcp.servers.dialog.headers")}</p>
                <KvEditor
                  value={headers}
                  onChange={setHeaders}
                  keyPlaceholder="Authorization"
                  valuePlaceholder="Bearer sk-..."
                />
                <p className="mt-1 text-[10px] text-muted-foreground">
                  {t("mcp.servers.dialog.headersHint")}
                </p>
              </div>
              {/* OAuth: it only needs to be touched here when the provider refuses
                  dynamic registration (Figma, for example, answers 403). */}
              <div className="rounded-md border">
                <button
                  type="button"
                  onClick={() => setOauthOpen((v) => !v)}
                  className="flex w-full items-center gap-1 px-3 py-2 text-left"
                >
                  <ChevronDown className={cn("size-3 shrink-0 transition-transform", !oauthOpen && "-rotate-90")} />
                  <span className="text-xs font-medium">{t("mcp.servers.dialog.oauth")}</span>
                </button>
                {oauthOpen && (
                  <div className="flex flex-col gap-2 border-t px-3 py-2">
                    <p className="text-[10px] text-muted-foreground">
                      {t("mcp.servers.dialog.oauthHint")}
                    </p>
                    <div>
                      <p className="mb-1 text-xs font-medium">{t("mcp.servers.dialog.oauthClientId")}</p>
                      <Input value={oauthClientId} onChange={(e) => setOauthClientId(e.target.value)} placeholder={t("mcp.servers.dialog.oauthClientIdPlaceholder")} />
                    </div>
                    <div>
                      <p className="mb-1 text-xs font-medium">{t("mcp.servers.dialog.oauthClientSecret")}</p>
                      <Input type="password" value={oauthClientSecret} onChange={(e) => setOauthClientSecret(e.target.value)} placeholder={t("mcp.servers.dialog.oauthClientSecretPlaceholder")} />
                    </div>
                    <div>
                      <p className="mb-1 text-xs font-medium">{t("mcp.servers.dialog.oauthScope")}</p>
                      <Input value={oauthScope} onChange={(e) => setOauthScope(e.target.value)} placeholder="mcp:connect" />
                    </div>
                    {tools.oauth && (
                      <div>
                        <p className="mb-1 text-xs font-medium">{t("mcp.servers.dialog.oauthRedirect")}</p>
                        <code className="block truncate rounded bg-muted px-2 py-1 text-[10px] font-mono text-muted-foreground">
                          {redirectUri || "…"}
                        </code>
                        <p className="mt-1 text-[10px] text-muted-foreground">
                          {t("mcp.servers.dialog.oauthRedirectHint")}
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <div>
                <p className="mb-1 text-xs font-medium">{t("mcp.servers.dialog.command")}</p>
                <Input value={command} onChange={(e) => setCommand(e.target.value)} placeholder="npx" />
              </div>
              <div>
                <p className="mb-1 text-xs font-medium">{t("mcp.servers.dialog.args")}</p>
                <Input value={args} onChange={(e) => setArgs(e.target.value)} placeholder={t("mcp.servers.dialog.argsPlaceholder")} />
              </div>
              <div>
                <p className="mb-1 text-xs font-medium">{t("mcp.servers.dialog.cwd")}</p>
                <div className="flex items-center gap-2">
                  <Input value={cwd} onChange={(e) => setCwd(e.target.value)} placeholder={t("mcp.servers.dialog.cwdPlaceholder")} className="flex-1" />
                  {tools.pickers && (
                    <Button type="button" variant="outline" size="sm" className="shrink-0 gap-1" onClick={() => void pickCwd()}>
                      <Folder className="size-3" />
                      {t("mcp.servers.dialog.select")}
                    </Button>
                  )}
                </div>
              </div>
              <div>
                <p className="mb-1 text-xs font-medium">{t("mcp.servers.dialog.env")}</p>
                <KvEditor
                  value={env}
                  onChange={setEnv}
                  keyPlaceholder="API_KEY"
                  valuePlaceholder="sk-..."
                />
                <p className="mt-1 text-[10px] text-muted-foreground">
                  {t("mcp.servers.dialog.envHint")}
                </p>
              </div>
            </>
          )}
          <div className="border-t pt-3">
            <p className="mb-2 text-xs font-medium text-muted-foreground">{t("mcp.servers.dialog.advanced")}</p>
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs font-medium">{t("mcp.servers.dialog.permissionMode")}</p>
                <p className="text-[10px] text-muted-foreground">{t("mcp.servers.dialog.permissionModeHint")}</p>
              </div>
              <Select value={permissionMode} onValueChange={(value) => setPermissionMode(value ?? '')}>
                <SelectTrigger className="w-36">
                  <SelectValue placeholder={t("mcp.servers.dialog.permissionInherit")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">{t("mcp.servers.dialog.permissionInherit")}</SelectItem>
                  <SelectItem value="ask">{t("mcp.servers.dialog.permissionAsk")}</SelectItem>
                  <SelectItem value="approve">{t("mcp.servers.dialog.permissionApprove")}</SelectItem>
                  <SelectItem value="full">{t("mcp.servers.dialog.permissionFull")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <div>
                <p className="text-xs font-medium">{t("mcp.servers.dialog.autoReconnect")}</p>
                <p className="text-[10px] text-muted-foreground">{t("mcp.servers.dialog.autoReconnectHint")}</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoReconnect}
                aria-label={t("mcp.servers.dialog.autoReconnect")}
                onClick={() => setAutoReconnect(!autoReconnect)}
                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
                  autoReconnect ? "bg-primary" : "bg-input"
                }`}
              >
                <span className={`inline-block size-4 rounded-full bg-background shadow-sm ring-0 transition-transform ${autoReconnect ? "translate-x-4" : "translate-x-0"}`} />
              </button>
            </div>
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
          <Button disabled={!name.trim() || saving} onClick={() => void save()}>
            {saving && <LoaderCircle className="size-3.5 animate-spin" />}
            {initial ? t("common.save") : t("common.add")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/* ------------------------------------------------------------------ */
/*  Dialog: Create Skill Manually                                      */
/* ------------------------------------------------------------------ */

function sanitizeSlugHint(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60)
}

function CreateSkillDialog({ open, onOpenChange, initial, draft }: {
  open: boolean
  onOpenChange: (v: boolean) => void
  initial?: Pick<Skill, "name" | "slug" | "description" | "content">
  /** `initial` is a suggestion from "ask Orbit": it is a NEW skill to review, not an edit. */
  draft?: boolean
}) {
  const { t } = useTranslation()
  const [name, setName] = useState("")
  const [slug, setSlug] = useState("")
  const [slugEdited, setSlugEdited] = useState(false)
  const [slugTouched, setSlugTouched] = useState(false)
  const [description, setDescription] = useState("")
  const [content, setContent] = useState("")
  const [saving, setSaving] = useState(false)
  const refresh = useSkillsStore((s) => s.refresh)

  useEffect(() => {
    if (open) {
      setName(initial?.name ?? "")
      setSlug(initial?.slug ?? "")
      setSlugEdited(!!initial)
      setSlugTouched(false)
      setDescription(initial?.description ?? "")
      setContent(initial?.content ?? "")
    }
  }, [open, initial])

  const slugError = useMemo(() => {
    if (!slugTouched || !slug) return ""
    if (!SLUG_REGEX.test(slug)) return t("mcp.skills.dialog.slugError")
    return ""
  }, [slug, slugTouched, t])

  const canSave = name.trim() && content.trim() && slug.trim() && !slugError

  const handleNameChange = (value: string) => {
    setName(value)
    if (!slugEdited) setSlug(sanitizeSlugHint(value))
  }

  const handleSlugChange = (value: string) => {
    setSlugEdited(true)
    setSlugTouched(true)
    setSlug(value.toLowerCase())
  }

  const save = async () => {
    if (!canSave) return
    setSaving(true)
    try {
      await skillsApi.create({
        name: name.trim(),
        description: description.trim(),
        content: content.trim(),
        slug: slug.trim(),
        oldSlug: !draft && initial?.slug !== slug.trim() ? initial?.slug : undefined,
      })
    } catch (err) {
      console.error("[skills] failed to create skill:", err)
    }
    await refresh()
    setSaving(false)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{initial && !draft ? t("mcp.skills.dialog.editTitle") : t("mcp.skills.dialog.createTitle")}</DialogTitle>
          <DialogDescription>
            {draft
              ? t("askOrbit.skills.review")
              : initial
                ? t("mcp.skills.dialog.editDescription")
                : t("mcp.skills.dialog.createDescription")}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <div>
            <p className="mb-1 text-xs font-medium">{t("mcp.skills.dialog.name")}</p>
            <Input
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
              placeholder={t("mcp.skills.dialog.namePlaceholder")}
            />
          </div>
          <div>
            <p className="mb-1 text-xs font-medium">{t("mcp.skills.dialog.slug")}</p>
            <div className="relative">
              <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-sm text-muted-foreground">
                /
              </span>
              <Input
                value={slug}
                onChange={(e) => handleSlugChange(e.target.value)}
                placeholder={t("mcp.skills.dialog.slugPlaceholder")}
                className={cn("pl-7", slugError && "border-destructive focus:border-destructive focus:ring-destructive/30")}
              />
            </div>
            {slugError && (
              <p className="mt-1 text-[11px] text-destructive">{slugError}</p>
            )}
          </div>
          <div>
            <p className="mb-1 text-xs font-medium">{t("mcp.skills.dialog.description")}</p>
            <Input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t("mcp.skills.dialog.descriptionPlaceholder")}
            />
          </div>
          <div>
            <p className="mb-1 text-xs font-medium">{t("mcp.skills.dialog.content")}</p>
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder={t("mcp.skills.dialog.contentPlaceholder")}
              className="min-h-[120px] w-full rounded-md border border-input bg-input/20 px-3 py-2 text-xs/relaxed outline-none placeholder:text-muted-foreground focus:border-ring focus:ring-2 focus:ring-ring/30"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
          <Button disabled={!canSave || saving} onClick={() => void save()}>
            {saving && <LoaderCircle className="size-3.5 animate-spin" />}
            {initial ? t("common.save") : t("mcp.skills.dialog.createButton")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/* ------------------------------------------------------------------ */
/*  Status badge                                                        */
/* ------------------------------------------------------------------ */

/**
 * OAuth server that still depends on the user: it was never authorized on this
 * device or the server went back to asking for authorization. Connected/disabled
 * have nothing to authorize, so the button disappears.
 */
function needsAuth(server: McpServerStatus): boolean {
  if (!server.usesOAuth) return false
  if (server.state === "connected" || server.state === "disabled") return false
  return !server.authorized || server.state === "unauthorized"
}

function StatusBadge({ state, error }: { state: string; error?: string }) {
  const { t } = useTranslation()
  const map: Record<string, { label: string; className: string }> = {
    connected: { label: t("mcp.servers.status.connected"), className: "text-emerald-500" },
    connecting: { label: t("mcp.servers.status.connecting"), className: "text-amber-500" },
    error: { label: error ?? t("mcp.servers.status.error"), className: "text-destructive" },
    disabled: { label: t("mcp.servers.status.disabled"), className: "text-muted-foreground" },
    unauthorized: { label: t("mcp.servers.status.unauthorized"), className: "text-amber-500" },
  }
  const s = map[state] ?? { label: state, className: "text-muted-foreground" }
  return <span className={cn("text-[10px] font-medium", s.className)}>{s.label}</span>
}

/* ------------------------------------------------------------------ */
/*  Official integrations: Nodara, Fracta                               */
/* ------------------------------------------------------------------ */

/** Nodara and Fracta expose the same state format (see @shared/nodara, @shared/fracta). */
type IntegrationStatus = NodaraStatus | FractaStatus

interface IntegrationDef {
  name: string
  icon: React.ReactNode
  api: {
    discover: () => Promise<IntegrationStatus>
    connect: () => Promise<IntegrationStatus>
    disconnect: () => Promise<IntegrationStatus>
  }
  /** Prefix of the keys in mcp.integrations: <key>Description, <key>Tools, <key>Hint... */
  i18nKey: "nodara" | "fracta"
  /** Codes the main process returns normalized (a raw 401 helps nobody). */
  errorCodes: Record<string, string>
  /** Download page; without it, "not installed" only re-checks the state. */
  site?: string
  beta?: boolean
}

const INTEGRATIONS: IntegrationDef[] = [
  {
    name: "Nodara",
    icon: <img src={nodaraLogo} alt="" className="size-8 shrink-0 rounded-lg object-cover" />,
    api: nodaraApi,
    i18nKey: "nodara",
    site: "https://nodaraapp.com",
    errorCodes: {
      "nodara-unauthorized": "unauthorized",
      "nodara-unreachable": "unreachable",
      "nodara-not-running": "notRunning",
      "nodara-not-found": "notFound",
      "nodara-no-token": "noToken",
    },
  },
  {
    name: "Fracta",
    icon: <img src={fractaLogo} alt="" className="size-8 shrink-0 rounded-lg object-cover" />,
    api: fractaApi,
    i18nKey: "fracta",
    beta: true,
    errorCodes: {
      "fracta-unauthorized": "unauthorized",
      "fracta-unreachable": "unreachable",
      "fracta-not-running": "notRunning",
      "fracta-not-found": "notFound",
      "fracta-no-token": "noToken",
      "fracta-disabled": "disabled",
    },
  },
]

/** While the card is open, it reflects the app opening/closing. */
const INTEGRATION_POLL_MS = 15_000

/** Badge color per state: green only when the tools are actually in the agent. */
const INTEGRATION_BADGE_TONE: Record<IntegrationStatus["state"], string> = {
  connected: "text-emerald-500",
  installed: "text-amber-500",
  error: "text-destructive",
  stopped: "text-muted-foreground",
  disabled: "text-muted-foreground",
  "not-installed": "text-muted-foreground",
}

/** Message of the current state — the card always shows what is missing to connect. */
function integrationHint(def: IntegrationDef, status: IntegrationStatus, t: TFunction): string {
  const prefix = `mcp.integrations.${def.i18nKey}`
  if (status.state === "connected") {
    return t(`${prefix}Tools`, { count: status.toolCount })
  }
  if (status.tokenStale) return t(`${prefix}StaleToken`)
  if (status.error) {
    const code = def.errorCodes[status.error]
    return code ? t(`${prefix}Error.${code}`) : status.error
  }
  return t(`${prefix}Hint.${status.state}`)
}

function IntegrationCard({ def, onChanged }: { def: IntegrationDef; onChanged: () => Promise<void> | void }) {
  const { t } = useTranslation()
  const [status, setStatus] = useState<IntegrationStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const { api } = def

  useEffect(() => {
    let alive = true
    const load = async () => {
      const next = await api.discover().catch(() => null)
      if (alive && next) setStatus(next)
    }
    void load()
    const timer = setInterval(() => void load(), INTEGRATION_POLL_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [api])

  // Connect also covers the repair: the main process rewrites the URL and token from the
  // file published by the app before reconnecting, so a 401 for an expired
  // token is solved with the same button.
  const run = async (action: () => Promise<IntegrationStatus>) => {
    setBusy(true)
    try {
      setStatus(await action())
      await onChanged()
    } finally {
      setBusy(false)
    }
  }

  const state = status?.state ?? "not-installed"
  const connected = state === "connected"
  const canConnect = state === "installed" || state === "error"
  // "stopped"/"disabled" depend on a user action inside the app — the
  // button only re-checks the state. Without a download page, "not installed" too.
  const canRetry = state === "stopped" || state === "disabled" || (state === "not-installed" && !def.site)
  const actionLabel = canConnect
    ? t(state === "installed" ? "mcp.integrations.connect" : "mcp.integrations.reconnect")
    : canRetry
      ? t("mcp.integrations.retry")
      : t("mcp.integrations.download", { name: def.name })

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-card p-3">
      {def.icon}
      <div className="min-w-[11rem] flex-1">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">{def.name}</span>
          {def.beta && (
            <span className="rounded-full border border-primary/30 bg-primary/10 px-1.5 py-px text-[9px] font-semibold uppercase leading-tight tracking-wide text-primary">
              {t("mcp.integrations.beta")}
            </span>
          )}
          {status && (
            <span className={cn("text-[10px] font-medium", INTEGRATION_BADGE_TONE[state])}>
              {t(`mcp.integrations.state.${state}`)}
            </span>
          )}
        </div>
        <p className="mt-0.5 text-[11px] text-muted-foreground">{t(`mcp.integrations.${def.i18nKey}Description`)}</p>
        {status && <Truncate text={integrationHint(def, status, t)}>
          <p className="mt-0.5 truncate text-[11px] text-muted-foreground/80">{integrationHint(def, status, t)}</p>
        </Truncate>}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {connected && (
          <Button size="sm" variant="ghost" className="gap-1" disabled={busy} onClick={() => void run(api.disconnect)}>
            {t("mcp.integrations.disconnect")}
          </Button>
        )}
        {!connected && (
          <Button
            size="sm"
            variant="outline"
            className="gap-1"
            disabled={busy}
            onClick={() => {
              if (canConnect) return void run(api.connect)
              if (canRetry) return void run(api.discover)
              if (def.site) window.open(def.site, "_blank")
            }}
          >
            {busy ? (
              <LoaderCircle className="size-3 animate-spin" />
            ) : canConnect ? (
              <Cable className="size-3" />
            ) : canRetry ? (
              <RefreshCw className="size-3" />
            ) : (
              <ExternalLink className="size-3" />
            )}
            {actionLabel}
          </Button>
        )}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/*  Main panel                                                         */
/* ------------------------------------------------------------------ */

export function McpSkillsPanel() {
  const { t } = useTranslation()
  const tools = useToolsRemote()
  const { skills, meta, mcpServers, refresh, directory: skillsDirectory } = useSkillsStore()
  const activeLocale = useLocaleStore((st) => st.activeLocale)
  const language = LOCALE_PROMPT_NAME[activeLocale]
  // Slugs being optimized, and progress of "optimize all"
  const [optimizingSlugs, setOptimizingSlugs] = useState<string[]>([])
  const [batch, setBatch] = useState<{ done: number; total: number } | null>(null)
  const [skillOptimizeError, setSkillOptimizeError] = useState("")
  const [mcpDialogOpen, setMcpDialogOpen] = useState(false)
  const [mcpEdit, setMcpEdit] = useState<McpServerConfig | undefined>()
  // The open form holds a suggestion from "ask Orbit" (a new item to review), not an edit.
  const [mcpDraft, setMcpDraft] = useState(false)
  const startCreation = useStartCreationChat()
  const [skillDialogOpen, setSkillDialogOpen] = useState(false)
  // The page shows one section at a time; the menu on the right switches it.
  const [requestedSection, setSection] = useState<ToolsSection>(() => useToolsNavStore.getState().consume() ?? "integrations")
  // The local apps' cards and the specialists stay on this machine: another desktop opens on MCP.
  const section: ToolsSection = !tools.localOnlySections && (requestedSection === "integrations" || requestedSection === "specialists") ? "mcp" : requestedSection
  const agentCount = useAgents().length
  const [root, setRoot] = useState<HTMLDivElement | null>(null)
  const stacked = useStacked(root, STACK_BELOW_PX)
  // Search of the page filters the open section; the skills also have an origin filter.
  const [query, setQuery] = useState("")
  const [skillFilter, setSkillFilter] = useState<"all" | "mine" | "builtin">("all")
  const pickSection = (next: ToolsSection) => {
    setSection(next)
    setQuery("")
  }
  const [hookCount, setHookCount] = useState(0)
  useEffect(() => {
    const load = () => void hooksApi.list().then((list) => setHookCount(list.length)).catch(() => setHookCount(0))
    load()
    return hooksApi.onChanged(load)
  }, [tools.remote])
  const [skillEdit, setSkillEdit] = useState<Skill | undefined>()
  const [skillDraft, setSkillDraft] = useState<Pick<Skill, "name" | "slug" | "description" | "content"> | undefined>()
  const [importError, setImportError] = useState("")
  const [viewContentSlug, setViewContent] = useState<string | null>(null)
  const viewSkill = viewContentSlug ? skills.find((s) => s.slug === viewContentSlug) ?? null : null
  // Name of the server with an action in progress (OAuth waits for the browser, it may take a while)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    void refresh().catch(() => {})
  }, [refresh, tools.remote])

  const runServerAction = async (name: string, action: () => Promise<unknown>) => {
    setBusy(name)
    try {
      await action()
      await refresh()
    } finally {
      setBusy(null)
    }
  }

  // Descriptions rewritten per server ("Optimize" button). Its own state, and
  // not the `busy` one, because optimizing does not reconnect the server: the card stays
  // usable while the auxiliary model writes.
  const [descriptions, setDescriptions] = useState<
    Record<string, { optimized: boolean; count: number; tools: number }>
  >({})
  const [optimizing, setOptimizing] = useState<string | null>(null)
  const [optimizeError, setOptimizeError] = useState<Record<string, string>>({})

  useEffect(() => {
    let alive = true
    const targets = mcpServers.filter((s) => s.state === "connected" && s.toolNames.length > 0)
    void Promise.all(
      targets.map(
        async (s) => [s.config.name, await mcpApi.descriptions(s.config.name).catch(() => null)] as const,
      ),
    ).then((rows) => {
      if (!alive) return
      const next: Record<string, { optimized: boolean; count: number; tools: number }> = {}
      for (const [name, state] of rows) if (state) next[name] = state
      setDescriptions(next)
    })
    return () => {
      alive = false
    }
  }, [mcpServers])

  const optimizeDescriptions = async (name: string) => {
    setOptimizing(name)
    setOptimizeError((current) => ({ ...current, [name]: "" }))
    try {
      const result = await mcpApi.optimize(name)
      setDescriptions((current) => ({
        ...current,
        [name]: { optimized: true, count: result.updated, tools: result.tools },
      }))
      await refresh()
    } catch (err) {
      const message = String((err as Error)?.message ?? err)
      // Without an auxiliary model the backend refuses BEFORE spending tokens: the card
      // invites to configure instead of showing the raw IPC error.
      setOptimizeError((current) => ({
        ...current,
        [name]: /aux/i.test(message) ? t("mcp.servers.optimizeNoAux") : message,
      }))
    } finally {
      setOptimizing(null)
    }
  }

  /** Turns the server on/off in the WHOLE APP — the per-conversation narrowing is in the
   *  tools popover of the composer. */
  const toggleServer = (name: string, enabled: boolean) =>
    runServerAction(name, async () => {
      const config = await mcpApi.config()
      config.servers = config.servers.map((server) => (server.name === name ? { ...server, enabled } : server))
      await mcpApi.save(config)
    })

  const optimizeOne = async (slug: string): Promise<boolean> => {
    setOptimizingSlugs((prev) => [...prev, slug])
    try {
      const result = await skillsApi.optimize(slug, skillsDirectory, language)
      if ("error" in result) {
        setSkillOptimizeError(
          result.error === "no-aux-model"
            ? t("mcp.skills.noAuxModel")
            : t("mcp.skills.optimizeFailed", { message: result.message ?? result.error }),
        )
        return false
      }
      setSkillOptimizeError("")
      return true
    } finally {
      setOptimizingSlugs((prev) => prev.filter((s) => s !== slug))
      await refresh()
    }
  }
  // In sequence, with progress: one request at a time keeps the auxiliary model's rate limit calm.
  const withoutCard = skills.filter((s) => s.source !== "builtin" && (meta[s.slug]?.state ?? "none") !== "valid")
  const optimizeAll = async () => {
    const queue = withoutCard.map((s) => s.slug)
    setBatch({ done: 0, total: queue.length })
    for (const [i, slug] of queue.entries()) {
      const ok = await optimizeOne(slug)
      setBatch({ done: i + 1, total: queue.length })
      if (!ok) break
    }
    setBatch(null)
  }
  const setPref = async (slug: string, patch: { pin?: boolean; never?: boolean }) => {
    await skillsApi.setPref(slug, patch)
    await refresh()
  }

  const importSkill = async () => {
    setImportError("")
    const result = await skillsApi.import()
    if (result.error) setImportError(result.error)
    if (result.imported) await refresh()
  }

  const needle = query.trim().toLowerCase()
  const matches = (...fields: Array<string | undefined>) =>
    !needle || fields.some((field) => field?.toLowerCase().includes(needle))
  const allMySkills = skills.filter((s) => s.source !== "builtin")
  const allBuiltinSkills = skills.filter((s) => s.source === "builtin")
  const skillMatches = (skill: Skill) => matches(skill.name, skill.slug, skill.description)
  const mySkills = skillFilter === "builtin" ? [] : allMySkills.filter(skillMatches)
  const builtinSkills = skillFilter === "mine" ? [] : allBuiltinSkills.filter(skillMatches)
  const visibleMcp = mcpServers.filter((server) =>
    matches(server.config.name, server.config.url, server.config.command, ...server.toolNames),
  )
  const renderSkill = (skill: Skill) => (
    <SkillRow
      key={skill.slug}
      skill={skill}
      meta={meta[skill.slug]}
      optimizing={optimizingSlugs.includes(skill.slug)}
      languageDiffers={Boolean(meta[skill.slug]?.card && meta[skill.slug]!.card!.lang !== language)}
      onView={() => setViewContent(skill.slug)}
      onEdit={() => { setSkillEdit(skill); setSkillDraft(undefined); setSkillDialogOpen(true) }}
      onRemove={async () => {
        await skillsApi.remove(skill.slug)
        await refresh()
      }}
      onOptimize={() => void optimizeOne(skill.slug)}
      onTogglePin={() => void setPref(skill.slug, { pin: !meta[skill.slug]?.prefs.pin })}
      onToggleNever={() => void setPref(skill.slug, { never: !meta[skill.slug]?.prefs.never })}
    />
  )
  const mcpAttention = mcpServers.some((server) => server.state === "error" || needsAuth(server))

  // The sections: a menu on the right when there is room, a row of tabs above the content when the
  // page is narrow (the side panel is open) — the same sections, only laid out to fit.
  const menu = (compact: boolean) => (
    <>
      {tools.localOnlySections && (
        <>
          <ToolsNavItem
            icon={Blocks}
            label={t("toolsPage.integrations")}
            count={INTEGRATIONS.length + CATALOG_COUNT}
            active={section === "integrations"}
            compact={compact}
            onClick={() => pickSection("integrations")}
          />
          {compact ? (
            <span className="mx-1 w-px shrink-0 self-stretch bg-border" role="separator" />
          ) : (
            <div className="mx-2 my-2 h-px bg-border" role="separator" />
          )}
        </>
      )}
      <ToolsNavItem
        icon={Cable}
        label={t("mcp.servers.title")}
        count={mcpServers.length}
        attention={mcpAttention}
        active={section === "mcp"}
        compact={compact}
        onClick={() => pickSection("mcp")}
      />
      <ToolsNavItem
        icon={Sparkles}
        label={t("mcp.skills.title")}
        count={skills.length}
        active={section === "skills"}
        compact={compact}
        onClick={() => pickSection("skills")}
      />
      <ToolsNavItem
        icon={Webhook}
        label={t("hooks.title")}
        count={hookCount}
        active={section === "hooks"}
        compact={compact}
        onClick={() => pickSection("hooks")}
      />
      {tools.localOnlySections && (
        <ToolsNavItem
          icon={Bot}
          label={t("specialists.title")}
          count={BUILTIN_PROFILES.length + agentCount}
          active={section === "specialists"}
          compact={compact}
          onClick={() => pickSection("specialists")}
        />
      )}
    </>
  )

  return (
    <div ref={setRoot} className="flex h-full min-w-0 flex-col">
      {stacked && (
        <nav aria-label={t("toolsPage.navLabel")} className="mb-3 flex shrink-0 gap-1 overflow-x-auto border-b pb-2">
          {menu(true)}
        </nav>
      )}
      <div className="flex min-h-0 flex-1">
      <div className="@container min-w-0 flex-1 overflow-y-auto pr-4">
        {section !== "integrations" && (
          <div className="sticky top-0 z-10 -mt-px mb-3 flex flex-wrap items-center gap-2 bg-background pb-1 pt-px">
            <div className="relative min-w-40 flex-1">
              <Search className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t(`toolsPage.search.${section}`)}
                aria-label={t(`toolsPage.search.${section}`)}
                className="h-8 pl-8 text-xs"
              />
            </div>
            {section === "skills" && (
              <Tabs value={skillFilter} onValueChange={(v) => setSkillFilter(v as typeof skillFilter)}>
                <TabsList>
                  <TabsTrigger value="all">{t("toolsPage.skillFilter.all", { count: skills.length })}</TabsTrigger>
                  <TabsTrigger value="mine">{t("toolsPage.skillFilter.mine", { count: allMySkills.length })}</TabsTrigger>
                  <TabsTrigger value="builtin">{t("toolsPage.skillFilter.builtin", { count: allBuiltinSkills.length })}</TabsTrigger>
                </TabsList>
              </Tabs>
            )}
          </div>
        )}
        {section === "integrations" && (
      <div>
        <div className="mb-2">
          <p className="text-sm font-semibold">{t("mcp.integrations.title")}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">{t("mcp.integrations.description")}</p>
        </div>
        <div className="flex flex-col gap-2">
          {INTEGRATIONS.map((def) => (
            <IntegrationCard key={def.name} def={def} onChanged={refresh} />
          ))}
        </div>
        <IntegrationsCatalog onChanged={refresh} />
      </div>

        )}

        {section === "mcp" && (
      <div>
        <div className="mb-2 flex items-center justify-between">
          <div>
            <p className="text-sm font-semibold">{t("mcp.servers.title")}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t("mcp.servers.description")}
            </p>
          </div>
          <CreateMenu
            label={t("mcp.servers.add")}
            options={[
              ...(tools.askOrbit
                ? [{
                    id: "ask",
                    icon: Wand2,
                    title: t("askOrbit.menu.mcp.title"),
                    description: t("askOrbit.menu.mcp.description"),
                    onSelect: () => void startCreation("mcp"),
                  }]
                : []),
              {
                id: "manual",
                icon: PenLine,
                title: t("askOrbit.menu.manual"),
                description: t("askOrbit.menu.mcp.manualDescription"),
                onSelect: () => { setMcpEdit(undefined); setMcpDraft(false); setMcpDialogOpen(true) },
              },
            ]}
          />
        </div>
        {mcpServers.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-6 text-center">
            <Cable className="size-6 text-muted-foreground/50" />
            <p className="text-xs text-muted-foreground">{t("mcp.servers.empty")}</p>
          </div>
        ) : visibleMcp.length === 0 ? (
          <p className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
            {t("toolsPage.noResults", { query: query.trim() })}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {visibleMcp.map((server) => {
              const active = server.state === "connected"
              return (
                <div key={server.config.name} className="flex flex-wrap items-start gap-x-3 gap-y-2 rounded-lg border bg-card p-3">
                  <div className={cn("flex size-8 items-center justify-center rounded-full", active ? "bg-emerald-500/10" : "bg-muted")}>
                    <Server className={cn("size-4", active ? "text-emerald-500" : "text-muted-foreground/50")} />
                  </div>
                  <div className="min-w-[11rem] flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium">{server.config.name}</span>
                      <StatusBadge state={server.state} error={server.error} />
                    </div>
                    {optimizeError[server.config.name] && (
                      <p className="mt-1 text-[10px] text-amber-500/90">{optimizeError[server.config.name]}</p>
                    )}
                    {server.state === "unauthorized" && server.error && (
                      <p className="mt-1 text-[10px] text-amber-500/90">{server.error}</p>
                    )}
                    {active && server.toolNames.length > 0 && (
                      <details className="group mt-1">
                        <summary className="cursor-pointer text-[10px] text-muted-foreground hover:text-foreground list-none flex items-center gap-1">
                          <ChevronDown className="size-3 shrink-0 transition-transform group-open:rotate-0 -rotate-90" />
                          {t("mcp.servers.toolsAvailable", { count: server.toolNames.length })}
                        </summary>
                        <div className="mt-1 flex flex-col gap-0.5">
                          {server.toolNames.map((name) => (
                            <Truncate text={name}>
                              <div key={name} className="truncate rounded bg-muted/50 px-2 py-1 text-[10px] font-mono text-muted-foreground">
                                {name}
                              </div>
                            </Truncate>
                          ))}
                        </div>
                      </details>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    {server.state === "connected" && server.toolNames.length > 0 && (
                      <Hint
                        label={
                          descriptions[server.config.name]?.optimized
                            ? t("mcp.servers.optimizeAgain")
                            : t("mcp.servers.optimizeHint")
                        }
                      >
                        <Button
                          size="sm"
                          variant={descriptions[server.config.name]?.optimized ? "ghost" : "outline"}
                          className="gap-1"
                          disabled={optimizing === server.config.name || busy === server.config.name}
                          onClick={() => void optimizeDescriptions(server.config.name)}
                        >
                          {optimizing === server.config.name ? (
                            <LoaderCircle className="size-3 animate-spin" />
                          ) : (
                            <Wand2 className="size-3" />
                          )}
                          {descriptions[server.config.name]?.optimized
                            ? t("mcp.servers.optimized", { count: descriptions[server.config.name].count })
                            : t("mcp.servers.optimize")}
                        </Button>
                      </Hint>
                    )}
                    <Switch
                      checked={server.config.enabled !== false}
                      disabled={busy === server.config.name}
                      title={t("mcp.servers.enabledHint")}
                      aria-label={t("mcp.servers.enabledHint")}
                      onCheckedChange={(checked) => void toggleServer(server.config.name, checked)}
                    />
                    {needsAuth(server) && !tools.oauth && (
                      <Hint label={t("mcp.servers.authorizeRemoteHint")}>
                        <Button size="sm" variant="outline" className="gap-1" disabled>
                          <KeyRound className="size-3" />
                          {t("mcp.servers.authorizeRemote")}
                        </Button>
                      </Hint>
                    )}
                    {needsAuth(server) && tools.oauth && (
                      <Hint label={t("mcp.servers.authorizeHint")}>
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-1"
                          disabled={busy === server.config.name}
                          onClick={() => void runServerAction(server.config.name, () => mcpApi.auth(server.config.name))}
                        >
       
                                       {busy === server.config.name
                          ? <LoaderCircle className="size-3 animate-spin" />
                          : <KeyRound className="size-3" />}
                        {server.authorized ? t("mcp.servers.reauthorize") : t("mcp.servers.authorize")}
                      </Button>
                      </Hint>
                    )}
                    <CardMenu
                      items={[
                        {
                          id: "reconnect",
                          label: t("mcp.servers.reconnect"),
                          icon: RefreshCw,
                          disabled: busy === server.config.name,
                          onSelect: () => void runServerAction(server.config.name, () => mcpApi.reconnect(server.config.name)),
                        },
                        {
                          id: "edit",
                          label: t("mcp.servers.edit"),
                          icon: Pencil,
                          onSelect: () => { setMcpEdit(server.config); setMcpDraft(false); setMcpDialogOpen(true) },
                        },
                        {
                          id: "remove",
                          label: t("mcp.servers.remove"),
                          icon: Trash2,
                          destructive: true,
                          onSelect: async () => {
                            const config = await mcpApi.config()
                            config.servers = config.servers.filter((s) => s.name !== server.config.name)
                            await mcpApi.save(config)
                            await refresh()
                          },
                        },
                      ]}
                    />
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

        )}

        {section === "skills" && (
      <div>
        <div className="mb-2 flex items-center justify-between">
          <div>
            <p className="text-sm font-semibold">{t("mcp.skills.title")}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t("mcp.skills.description")}
            </p>
          </div>
          <CreateMenu
            label={t("mcp.skills.create")}
            options={[
              ...(tools.askOrbit
                ? [{
                    id: "ask",
                    icon: Wand2,
                    title: t("askOrbit.menu.skills.title"),
                    description: t("askOrbit.menu.skills.description"),
                    onSelect: () => void startCreation("skill"),
                  }]
                : []),
              {
                id: "manual",
                icon: PenLine,
                title: t("mcp.skills.createMenu.manual.title"),
                description: t("mcp.skills.createMenu.manual.description"),
                onSelect: () => { setSkillEdit(undefined); setSkillDraft(undefined); setSkillDialogOpen(true) },
              },
              ...(tools.pickers
                ? [{
                    id: "import",
                    icon: FileUp,
                    title: t("mcp.skills.createMenu.import.title"),
                    description: t("mcp.skills.createMenu.import.description"),
                    onSelect: () => void importSkill(),
                  }]
                : []),
            ]}
          />
        </div>
        {importError && (
          <p className="mb-2 text-[11px] text-destructive">{importError}</p>
        )}
        {skillOptimizeError && <p className="mb-2 text-[11px] text-destructive">{skillOptimizeError}</p>}
        {withoutCard.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            className="mb-2 gap-1"
            disabled={batch !== null}
            onClick={() => void optimizeAll()}
          >
            {batch ? <LoaderCircle className="size-3.5 animate-spin" /> : <Wand2 className="size-3.5" />}
            {batch
              ? t("mcp.skills.optimizing", { done: batch.done, total: batch.total })
              : t("mcp.skills.optimizeAll", { count: withoutCard.length })}
          </Button>
        )}
        {skills.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-6 text-center">
            <Sparkles className="size-6 text-muted-foreground/50" />
            <p className="text-xs text-muted-foreground">{t("mcp.skills.empty")}</p>
          </div>
        ) : mySkills.length === 0 && builtinSkills.length === 0 ? (
          <p className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
            {needle ? t("toolsPage.noResults", { query: query.trim() }) : t("toolsPage.noSkillsInFilter")}
          </p>
        ) : (
          <div className="flex flex-col gap-4">
            {mySkills.length > 0 && (
              <div>
                <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">
                  {t("mcp.skills.groupMine", { count: mySkills.length })}
                </p>
                <div className="flex flex-col gap-2">{mySkills.map(renderSkill)}</div>
              </div>
            )}
            {builtinSkills.length > 0 && (
              <div>
                <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">
                  {t("mcp.skills.groupBuiltin", { count: builtinSkills.length })}
                </p>
                <div className="flex flex-col gap-2">{builtinSkills.map(renderSkill)}</div>
              </div>
            )}
          </div>
        )}
        <p className="mt-2 text-[11px] text-muted-foreground">{t("mcp.skills.rulesHint")}</p>
      </div>

        )}

        {section === "hooks" && <HooksPanel query={query} />}
        {section === "specialists" && <SpecialistsPanel query={query} />}
      </div>

      {!stacked && (
        <nav aria-label={t("toolsPage.navLabel")} className="flex w-60 shrink-0 flex-col gap-0.5 border-l pl-3">
          {menu(false)}
        </nav>
      )}
      </div>

      {/* Dialogs */}
      <McpServerDialog open={mcpDialogOpen} onOpenChange={setMcpDialogOpen} initial={mcpEdit} draft={mcpDraft} />
      <CreateSkillDialog
        open={skillDialogOpen}
        onOpenChange={setSkillDialogOpen}
        initial={skillDraft ?? skillEdit}
        draft={!!skillDraft}
      />
      <SkillContentDialog
        skill={viewSkill}
        open={viewContentSlug !== null}
        onOpenChange={(o) => { if (!o) setViewContent(null) }}
      />
    </div>
  )
}

/** Below this width of the page the section menu becomes a row of tabs above the content. */
const STACK_BELOW_PX = 700

function ToolsNavItem({ icon: Icon, label, count, attention, active, compact, onClick }: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  count: number
  attention?: boolean
  active: boolean
  /** In the row of tabs above the content (narrow page). */
  compact?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      className={cn(
        "flex items-center gap-2.5 rounded-lg px-3 py-2 text-left font-medium transition-colors",
        compact ? "shrink-0 whitespace-nowrap text-xs" : "text-sm",
        active ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
      )}
    >
      <Icon className="size-4 shrink-0" />
      <span className={cn(!compact && "min-w-0 flex-1 truncate")}>{label}</span>
      {attention ? <span className="size-1.5 shrink-0 rounded-full bg-amber-500" aria-hidden /> : null}
      <span className="text-[11px] font-normal text-muted-foreground">{count}</span>
    </button>
  )
}

// ─── Skill Content Dialog ──────────────────────────────────────────────────────

function SkillContentDialog({
  skill,
  open,
  onOpenChange,
}: {
  skill: Skill | null
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent style={{ maxWidth: "56rem" }}>
        <DialogHeader>
          <DialogTitle className="pr-6 text-sm font-medium">@{skill?.slug}</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            {skill?.name}{skill?.description ? ` — ${skill.description}` : ""}
          </DialogDescription>
        </DialogHeader>
        <ScrollArea className="max-h-[60vh] w-full overflow-x-auto pr-3">
          {skill?.content ? (
            <div className="w-full break-words">
              <AssistantMarkdown>{skill.content}</AssistantMarkdown>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{t("mcp.skills.noContent")}</p>
          )}
        </ScrollArea>
      </DialogContent>
    </Dialog>
  )
}
