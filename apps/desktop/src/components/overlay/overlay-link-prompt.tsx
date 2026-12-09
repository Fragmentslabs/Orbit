import { useState } from "react"
import { useTranslation } from "react-i18next"
import { Check, Copy, ExternalLink, X } from "lucide-react"
import type { LinkSafetyModalProps } from "streamdown"
import { appSettingsApi, overlayApi } from "@/src/lib/ipc"

/**
 * Link confirmation of the panel. The default one from the Markdown renderer is a full-window
 * modal, which in this small panel covers everything; here it is a single slim bar at the
 * bottom with the address and the two choices (copy / open).
 */
export function OverlayLinkPrompt({ isOpen, onClose, url }: LinkSafetyModalProps) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  if (!isOpen) return null

  const host = (() => {
    try {
      return new URL(url).host
    } catch {
      return url
    }
  })()

  const copy = () => {
    void overlayApi.copy(url).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    })
  }
  const open = () => {
    appSettingsApi.openExternal(url)
    onClose()
  }

  return (
    <div
      role="dialog"
      className="fixed inset-x-2 bottom-2 z-50 flex items-center gap-2 rounded-lg border bg-popover px-2.5 py-1.5 text-[12px] text-popover-foreground shadow-md"
    >
      <span className="min-w-0 flex-1 truncate text-muted-foreground" title={url}>
        {host}
      </span>
      <button type="button" onClick={copy} className="flex items-center gap-1 rounded px-1.5 py-1 hover:bg-muted">
        {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
        {copied ? t("overlay.copied") : t("overlay.copy")}
      </button>
      <button type="button" onClick={open} className="flex items-center gap-1 rounded px-1.5 py-1 hover:bg-muted">
        <ExternalLink className="size-3" />
        {t("overlay.linkOpen")}
      </button>
      <button type="button" onClick={onClose} aria-label={t("overlay.linkClose")} className="rounded p-1 text-muted-foreground hover:bg-muted">
        <X className="size-3" />
      </button>
    </div>
  )
}

export const OVERLAY_LINK_SAFETY = {
  enabled: true,
  renderModal: (props: LinkSafetyModalProps) => <OverlayLinkPrompt {...props} />,
}
