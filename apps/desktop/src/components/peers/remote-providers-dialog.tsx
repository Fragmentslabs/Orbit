import { useMemo } from "react"
import { useTranslation } from "react-i18next"
import { Loader2 } from "lucide-react"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { ModelSelectorLogo } from "@/src/components/ai/model-selector"
import { KindBadge } from "@/src/components/providers/parts"
import { providerPaymentKind } from "@/src/lib/provider-endpoint"
import { useEnvProviders } from "@/src/hooks/use-env-providers"
import { usePeersStore } from "@/src/stores/peers-store"

/**
 * "Manage providers" of the model picker while another desktop is on screen: the providers
 * THAT machine has connected, with how many models each offers. Connecting or removing one is
 * done on that machine — the keys live there — so this lists what the remote chats can use.
 */
export function RemoteProvidersDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation()
  const { catalog, connectedProviders, loading, peerId } = useEnvProviders()
  const peerName = usePeersStore((s) => s.snapshot?.peers.find((p) => p.peerId === peerId)?.name ?? "")
  const items = useMemo(
    () =>
      connectedProviders
        .filter((id) => catalog[id])
        .map((id) => ({ id, provider: catalog[id], count: Object.keys(catalog[id].models).length })),
    [catalog, connectedProviders],
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("peers.remote.providersTitle", { name: peerName })}</DialogTitle>
          <DialogDescription>{t("peers.remote.providersHint", { name: peerName })}</DialogDescription>
        </DialogHeader>
        <div className="flex max-h-80 flex-col gap-0.5 overflow-y-auto">
          {loading ? (
            <div className="flex items-center justify-center py-6">
              <Loader2 className="size-4 animate-spin text-muted-foreground" />
            </div>
          ) : items.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">{t("peers.remote.providersEmpty", { name: peerName })}</p>
          ) : (
            items.map(({ id, provider, count }) => {
              const kind = providerPaymentKind(provider)
              return (
                <div key={id} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm">
                  <ModelSelectorLogo provider={id} />
                  <span className="min-w-0 flex-1 truncate">{provider.name}</span>
                  {kind ? <KindBadge kind={kind} /> : null}
                  <span className="shrink-0 text-xs text-muted-foreground">{t("providers.home.models", { count })}</span>
                </div>
              )
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
