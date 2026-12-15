import { useImageStore } from "@/src/stores/image-store"
import { useCatalogModelLabel, useProviderStore, type SelectedModel } from "@/src/stores/provider-store"

/**
 * The chat model that writes prompts for the Images page: the one the person chose for this
 * (the gear next to "Improve prompt") or, when none was chosen, the one selected in the chat.
 */
export function useImageWriter(): { writer: SelectedModel | null; chosen: SelectedModel | null; name: string | null; on: boolean } {
  const selected = useProviderStore((s) => s.selectedModel)
  const chosen = useImageStore((s) => s.writer)
  const improve = useImageStore((s) => s.improve)
  const writer = chosen ?? selected
  const name = useCatalogModelLabel(writer)
  return { writer, chosen, name, on: improve && Boolean(writer) }
}
