import type { DragEvent } from "react"
import { assetUrl, mediaKind, mediaMime, thumbUrl, MEDIA_DND_MIME, type MediaEntry } from "@shared/media"

/**
 * Starts the drag of a gallery piece TO THE COMPOSER, as an attachment.
 *
 * Every tile that shows a piece — the Media tab and the "Recent" shelf of the hub — drags the
 * same payload: only the IDENTITY of the item (id, name, type and a preview URL). The attachment
 * stays a REFERENCE to the file that is already here: nothing is copied, and the drop pastes no
 * path as text into the input (see `attachMediaDrag` in ai/prompt-input.tsx).
 */
export function startMediaDrag(event: DragEvent, entry: MediaEntry, isDark: boolean): void {
  event.dataTransfer.setData(
    MEDIA_DND_MIME,
    JSON.stringify({
      id: entry.id,
      name: entry.name || entry.id,
      kind: mediaKind(entry),
      mime: mediaMime(entry),
      url: thumbUrl(entry, isDark) ?? assetUrl(entry),
    }),
  )
  event.dataTransfer.setData("text/plain", assetUrl(entry))
  event.dataTransfer.effectAllowed = "copy"
}
