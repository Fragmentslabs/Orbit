import { useState, type RefObject } from "react"
import { Loader2 } from "lucide-react"
import type { CatalogProvider } from "@shared/chat"
import { useProviderStore } from "@/src/stores/provider-store"
import { ApiScreen, LocalScreen, PlanScreen } from "./add-screens"
import { useConnectedProviders } from "./connected"
import { FirstRun, Home, type AddPath } from "./home"
import { CustomProviderDialog } from "./provider-parts"
import { ProviderDetail } from "./provider-detail"

/**
 * The Providers tab. It answers one question first, "what is connected?", and only then offers to add
 * more: with nothing connected it opens on the three ways to start, each with its own screen.
 */
type View = { name: "home" } | { name: "add"; path: AddPath } | { name: "detail"; id: string }

export function ProvidersScreen({ searchInputRef }: { searchInputRef?: RefObject<HTMLInputElement> }) {
  const connected = useConnectedProviders()
  const loading = useProviderStore((s) => s.loading)
  const [view, setView] = useState<View>({ name: "home" })
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editProvider, setEditProvider] = useState<CatalogProvider | undefined>(undefined)
  /** The name the registration opens filled with (it comes from a search with no result). */
  const [newName, setNewName] = useState("")

  const home = () => setView({ name: "home" })
  const openDialog = (provider?: CatalogProvider, name = "") => {
    setEditProvider(provider)
    setNewName(name)
    setDialogOpen(true)
  }

  // A provider that was removed leaves its detail: the list is the place to land.
  const current: View = view.name === "detail" && !connected.some((c) => c.id === view.id) ? { name: "home" } : view

  let body
  if (current.name === "add" && current.path === "plan") {
    body = <PlanScreen onBack={home} onOpenModels={(id) => setView({ name: "detail", id })} />
  } else if (current.name === "add" && current.path === "api") {
    body = <ApiScreen onBack={home} onAddOwn={(name) => openDialog(undefined, name)} searchInputRef={searchInputRef} />
  } else if (current.name === "add") {
    body = <LocalScreen onBack={home} onAddOwn={() => openDialog()} onEdit={(provider) => openDialog(provider)} />
  } else if (current.name === "detail") {
    const item = connected.find((c) => c.id === current.id)
    body = item ? <ProviderDetail item={item} onBack={home} onEdit={(provider) => openDialog(provider)} /> : null
  } else if (connected.length === 0) {
    body = loading ? (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
      </div>
    ) : (
      <FirstRun onChoose={(path) => setView({ name: "add", path })} />
    )
  } else {
    body = <Home connected={connected} onOpen={(id) => setView({ name: "detail", id })} onAdd={(path) => setView({ name: "add", path })} />
  }

  return (
    <div className="h-full">
      {body}
      <CustomProviderDialog open={dialogOpen} onOpenChange={setDialogOpen} editProvider={editProvider} initialName={newName} />
    </div>
  )
}
