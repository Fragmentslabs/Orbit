import { memo, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { Check, ChevronRight, Copy, ExternalLink, Info, Loader2, RefreshCw, Terminal } from "lucide-react"
import { runtimeProviderId, type RuntimeSignInPrompt, type RuntimeStatus } from "@shared/agent-runtimes"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { appSettingsApi, runtimesApi } from "@/src/lib/ipc"
import { Hint } from "@/components/ui/hint"
import { ProviderIcon } from "@/src/components/providers/provider-icon"
import { useProviderStore } from "@/src/stores/provider-store"

type RowState = "missing" | "outdated" | "signed-out" | "broken" | "ready"

function stateOf(status: RuntimeStatus): RowState {
  if (!status.installed) return "missing"
  if (status.outdated) return "outdated"
  if (status.auth.kind === "signed-out") return "signed-out"
  // Installed and signed in, but the CLI could not list a model: it cannot answer, and it says why.
  if (status.models.length === 0 && status.error) return "broken"
  return "ready"
}

function CopyCommand({ command }: { command: string }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex items-center gap-2 rounded-md bg-muted px-2.5 py-1.5">
      <Terminal className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <code className="min-w-0 flex-1 truncate font-mono text-xs">{command}</code>
      <Button
        size="sm"
        variant="outline"
        className="h-6 gap-1 px-2 text-xs"
        onClick={() => {
          void navigator.clipboard.writeText(command).then(() => {
            setCopied(true)
            window.setTimeout(() => setCopied(false), 1500)
          })
        }}
      >
        {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
        {copied ? t("providers.runtime.copied") : t("providers.runtime.copy")}
      </Button>
    </div>
  )
}

/**
 * One agent CLI in the Providers list: what Orbit found on this computer, and the one
 * action that moves it forward (install, update, sign in, check again).
 */
/** A sign-in code, one box per character as the provider's own page shows it. A dash stays a dash. */
function CodeBoxes({ code }: { code: string }) {
  return (
    <div role="img" aria-label={code} className="flex items-center gap-1">
      {[...code].map((char, i) =>
        char === "-" ? (
          <span key={i} aria-hidden="true" className="mx-0.5 h-px w-2 bg-muted-foreground/60" />
        ) : (
          <span
            key={i}
            aria-hidden="true"
            className="flex h-8 w-6 items-center justify-center rounded-md border bg-background font-mono text-sm font-semibold"
          >
            {char}
          </span>
        ),
      )}
    </div>
  )
}

export const RuntimeRow = memo(function RuntimeRow({ status, onOpen }: { status: RuntimeStatus; /** Opens the models of a ready runtime. */ onOpen?: () => void }) {
  const { t } = useTranslation()
  const refreshRuntimes = useProviderStore((s) => s.refreshRuntimes)
  const signInRuntime = useProviderStore((s) => s.signInRuntime)
  const cancelRuntimeSignIn = useProviderStore((s) => s.cancelRuntimeSignIn)
  const [checking, setChecking] = useState(false)
  const [signingIn, setSigningIn] = useState(false)
  const [code, setCode] = useState("")
  const [codeSent, setCodeSent] = useState(false)
  /** The page and the code that the CLI asked the person to confirm, while a sign-in runs. */
  const [prompt, setPrompt] = useState<RuntimeSignInPrompt | null>(null)

  useEffect(() => {
    if (!signingIn) return
    return runtimesApi.onSignInPrompt((id, next) => {
      if (id === status.id) setPrompt(next)
    })
  }, [signingIn, status.id])
  const [error, setError] = useState<string | null>(null)

  const state = stateOf(status)
  const freeModels = status.models.filter((m) => m.free).length
  const command = status.installCommand

  const recheck = async () => {
    setChecking(true)
    setError(null)
    try {
      await refreshRuntimes(true)
    } finally {
      setChecking(false)
    }
  }

  const submitCode = async () => {
    if (!code.trim()) return
    await runtimesApi.submitSignInCode(status.id, code)
    setCode("")
    setCodeSent(true)
  }

  const signIn = async () => {
    setSigningIn(true)
    setPrompt(null)
    setCodeSent(false)
    setCode("")
    setError(null)
    try {
      await signInRuntime(status.id)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      // Cancelling is the person's choice, not a failure.
      if (!/cancel/iu.test(message)) setError(message.replace(/^Error invoking remote method '[^']+': (Error: )?/u, ""))
    } finally {
      setSigningIn(false)
    }
  }

  const detail =
    state === "missing"
      ? t("providers.runtime.notFound", { name: status.label })
      : [
          status.version ? t("providers.runtime.version", { version: status.version }) : null,
          state === "ready"
            ? freeModels > 0
              ? t("providers.runtime.freeModels", { count: freeModels })
              : t("providers.runtime.models", { count: status.models.length })
            : null,
          state === "ready" && status.auth.kind === "signed-in" && status.auth.account ? status.auth.account : null,
        ]
          .filter(Boolean)
          .join(" · ")

  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3">
      <div className="flex items-center gap-2">
        <ProviderIcon id={runtimeProviderId(status.id)} />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-1.5 truncate text-sm font-medium">
            {status.label}
            {status.id === "claude-code" && (
              <Hint label={t("providers.runtime.claudeTerms")}>
                <button type="button" aria-label={t("providers.runtime.termsLabel")} className="text-muted-foreground hover:text-foreground">
                  <Info className="size-3.5" aria-hidden="true" />
                </button>
              </Hint>
            )}
          </span>
          {detail && <span className="truncate text-xs text-muted-foreground">{detail}</span>}
        </div>

        {state === "ready" && (
          <Badge variant="secondary" className="gap-1 text-[10px]">
            <Check className="size-3" />
            {status.auth.kind === "not-required" ? t("providers.runtime.ready") : t("providers.connected")}
          </Badge>
        )}
        {state === "signed-out" && <Badge variant="outline" className="text-[10px]">{t("providers.runtime.signInNeeded")}</Badge>}
        {state === "broken" && <Badge variant="destructive" className="text-[10px]">{t("providers.runtime.problem")}</Badge>}
        {state === "outdated" && (
          <Badge variant="destructive" className="text-[10px]">{t("providers.runtime.updateRequired")}</Badge>
        )}
        {state === "missing" && (
          <Badge variant="outline" className="text-[10px] text-muted-foreground">{t("providers.runtime.notInstalled")}</Badge>
        )}

        {state === "ready" && onOpen && (
          <Button size="sm" variant="ghost" className="gap-1" onClick={onOpen}>
            {t("providers.runtime.viewModels")}
            <ChevronRight className="size-3.5" />
          </Button>
        )}
        {state === "signed-out" && status.canSignIn && !signingIn && (
          <Button size="sm" className="gap-1" onClick={() => void signIn()}>
            {t("providers.runtime.signIn")}
          </Button>
        )}
        {signingIn && (
          <Button size="sm" variant="outline" className="gap-1" onClick={() => void cancelRuntimeSignIn(status.id)}>
            <Loader2 className="size-3.5 animate-spin" />
            {t("providers.runtime.waitingBrowser")}
          </Button>
        )}
        <Hint label={t("providers.runtime.recheck")}>
          <Button size="icon-sm" variant="ghost" disabled={checking || signingIn} onClick={() => void recheck()}>
            <RefreshCw className={checking ? "size-3.5 animate-spin" : "size-3.5"} />
          </Button>
        </Hint>
      </div>

      {state === "missing" && command && (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs text-muted-foreground">{t("providers.runtime.installWith")}</p>
          <CopyCommand command={command} />
        </div>
      )}
      {state === "outdated" && (
        <p className="text-xs text-muted-foreground">
          {t("providers.runtime.updateHint", { name: status.label, minVersion: status.minVersion ?? "" })}
        </p>
      )}
      {signingIn && prompt && (prompt.code || prompt.url) && (
        <div className="flex flex-col gap-2 rounded-lg border bg-muted/30 p-3">
          <p className="text-xs text-muted-foreground">{prompt.code ? t("providers.runtime.confirmCode") : t("providers.runtime.openPage")}</p>
          <div className="flex flex-wrap items-center gap-2">
            {prompt.code && <CodeBoxes code={prompt.code} />}
            {prompt.code && (
              <Hint label={t("providers.runtime.copy")}>
                <Button size="icon-sm" variant="ghost" aria-label={t("providers.runtime.copy")} onClick={() => void navigator.clipboard.writeText(prompt.code ?? "")}>
                  <Copy className="size-3.5" />
                </Button>
              </Hint>
            )}
            {prompt.url && (
              <Button size="sm" variant="outline" className="ml-auto gap-1" onClick={() => appSettingsApi.openExternal(prompt.url ?? "")}>
                <ExternalLink className="size-3.5" />
                {t("providers.runtime.openPageButton")}
              </Button>
            )}
          </div>
        </div>
      )}
      {signingIn && status.signInWithCode && (
        <div className="flex flex-col gap-1.5">
          <p className="text-xs text-muted-foreground">{codeSent ? t("providers.runtime.codeSent") : t("providers.runtime.codeHint")}</p>
          <div className="flex gap-2">
            <Input
              value={code}
              autoComplete="off"
              spellCheck={false}
              placeholder={t("providers.runtime.codePlaceholder")}
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void submitCode()
              }}
            />
            <Button disabled={!code.trim()} onClick={() => void submitCode()}>
              {t("providers.runtime.codeSend")}
            </Button>
          </div>
        </div>
      )}
      {state === "signed-out" && !signingIn && (
        <p className="text-xs text-muted-foreground">
          {status.canSignIn ? t("providers.runtime.signInHint") : t("providers.runtime.signInOutside", { name: status.label })}
        </p>
      )}
      {status.id === "claude-code" && state === "signed-out" && (
        <p className="text-xs text-muted-foreground">{t("providers.runtime.claudeTerms")}</p>
      )}
      {state === "broken" && status.error && (
        <p role="alert" className="text-xs text-destructive">
          {status.error}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {t("providers.runtime.signInFailed", { message: error })}
        </p>
      )}
    </div>
  )
})
