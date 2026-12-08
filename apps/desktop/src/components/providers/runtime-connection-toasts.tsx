import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { PlugZap, X } from "lucide-react"
import type { RuntimeConnectionLost } from "@shared/agent-runtimes"
import { Button } from "@/components/ui/button"
import { runtimesApi } from "@/src/lib/ipc"
import { useProviderStore } from "@/src/stores/provider-store"
import { useSettingsUi } from "@/src/stores/settings-ui"
import { ProviderIcon } from "./provider-icon"

const VISIBLE_MS = 12_000
const MAX_ON_SCREEN = 3

/**
 * The toast of a plan provider that lost its connection and could not be reconnected by the app:
 * a card at the top right, below the chat header. The retries are the main process's (agent-runtimes/connection-watch.ts);
 * this only draws what arrives.
 */
export function RuntimeConnectionToasts() {
  const [items, setItems] = useState<RuntimeConnectionLost[]>([])

  useEffect(
    () =>
      runtimesApi.onConnectionLost((lost) => {
        setItems((prev) => [...prev.filter((item) => item.id !== lost.id), lost].slice(-MAX_ON_SCREEN))
      }),
    [],
  )

  const dismiss = useCallback((id: string) => setItems((prev) => prev.filter((item) => item.id !== id)), [])

  if (items.length === 0) return null
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-4 top-[98px] z-[70] flex w-full max-w-[300px] flex-col items-end gap-2"
    >
      {items.map((item) => (
        <Toast key={item.id} lost={item} onDone={() => dismiss(item.id)} />
      ))}
    </div>
  )
}

function Toast({ lost, onDone }: { lost: RuntimeConnectionLost; onDone: () => void }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  // The toast stays while a sign-in is waiting for the person on the provider's page.
  useEffect(() => {
    if (busy) return
    const timer = setTimeout(onDone, VISIBLE_MS)
    return () => clearTimeout(timer)
  }, [onDone, busy])

  const reconnect = async () => {
    // A sign-in that needs a code is finished in the settings, where the field is.
    if (lost.signInWithCode || !lost.canSignIn) {
      useSettingsUi.getState().openSettings("providers")
      onDone()
      return
    }
    setBusy(true)
    setFailed(false)
    try {
      await useProviderStore.getState().signInRuntime(lost.id)
      onDone()
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  return (
    <div
      role="alert"
      className="pointer-events-auto w-full rounded-xl border border-border/70 bg-popover/95 px-2.5 py-2 shadow-lg backdrop-blur-md animate-in fade-in-0 slide-in-from-top-2"
    >
      <div className="flex items-center gap-2">
        {/* The red plug on the logo is what says "something is wrong": without it the card reads as a plain notice. */}
        <span className="relative shrink-0">
          <ProviderIcon id={`cli:${lost.id}`} className="size-5 rounded-[4px]" />
          <PlugZap className="absolute -bottom-1 -right-1 size-3 rounded-[3px] bg-popover text-destructive" aria-hidden="true" />
        </span>
        <p className="min-w-0 flex-1 truncate text-xs font-semibold text-foreground">
          {t("runtimeConnection.title", { name: lost.label })}
        </p>
        <button
          type="button"
          onClick={onDone}
          aria-label={t("common.close")}
          className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="size-3" />
        </button>
      </div>
      <p className="mt-1 line-clamp-3 text-[10.5px] leading-snug text-muted-foreground">
        {t(lost.reason === "signed-out" ? "runtimeConnection.signedOut" : "runtimeConnection.unavailable")}
      </p>
      {failed && <p className="mt-0.5 text-[11px] text-destructive">{t("runtimeConnection.failed")}</p>}
      <Button size="sm" variant="secondary" className="mt-1.5 h-6 gap-1 px-2 text-[11px]" disabled={busy} onClick={() => void reconnect()}>
        <PlugZap className="size-3" aria-hidden="true" />
        {t(busy ? "runtimeConnection.reconnecting" : lost.canSignIn && !lost.signInWithCode ? "runtimeConnection.reconnect" : "runtimeConnection.openSettings")}
      </Button>
    </div>
  )
}
