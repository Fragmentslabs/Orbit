import { useState } from "react"
import { useTranslation } from "react-i18next"
import { Check, Download, ExternalLink, Loader2, ShieldAlert, Trash2, X } from "lucide-react"
import type { SpeechModelInfo } from "@shared/voice-gen"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { formatBytes } from "@/src/lib/image-sizes"
import { pickableLanguages } from "@/src/lib/voice-file"
import { speechApi, speechErrorMessage } from "@/src/lib/speech-ipc"
import { useVoiceStore } from "@/src/stores/voice-store"

/** What the model can do, in the person's language: only what its declaration says. */
export function capabilityLines(info: SpeechModelInfo, t: (key: string, options?: Record<string, unknown>) => string): string[] {
  const { speech } = info.spec
  const languages = pickableLanguages(speech.languages)
  const unverified = languages.filter((l) => !speech.verifiedLanguages.includes(l))
  return [
    speech.clone ? t("voiceLab.capabilities.clone") : t("voiceLab.capabilities.noClone"),
    ...(speech.voiceDesign ? [t("voiceLab.capabilities.design")] : []),
    speech.nonVerbalTags.length > 0 ? t("voiceLab.capabilities.tags", { tags: speech.nonVerbalTags.slice(0, 3).join(" ") + (speech.nonVerbalTags.length > 3 ? " …" : "") }) : t("voiceLab.capabilities.noTags"),
    speech.languages.includes("*") ? t("voiceLab.capabilities.manyLanguages") : t("voiceLab.capabilities.languages", { languages: languages.join(", ") }),
    ...(unverified.length > 0 && !speech.languages.includes("*") ? [t("voiceLab.capabilities.unverified", { languages: unverified.join(", ") })] : []),
    ...(speech.clone ? [t("voiceLab.capabilities.reference", { seconds: speech.maxReferenceSeconds })] : []),
  ]
}

/**
 * One speech model as a card: what it is and can do, how big, the licence, and the action that
 * fits its state. A licence that is not plainly commercial-safe has to be accepted before the
 * download starts (the engine refuses otherwise).
 */
export function SpeechModelCard({
  info,
  selected,
  onSelect,
}: {
  info: SpeechModelInfo
  selected?: boolean
  onSelect?: () => void
}) {
  const { t } = useTranslation()
  const load = useVoiceStore((s) => s.load)
  const fail = useVoiceStore((s) => s.fail)
  const [accepting, setAccepting] = useState(false)
  const { spec } = info
  const downloading = info.state === "downloading"
  const installed = info.state === "installed"
  const percent = info.totalBytes > 0 ? Math.min(100, Math.floor((info.receivedBytes / info.totalBytes) * 100)) : 0
  const commercial = spec.license.commercialUse

  const start = async () => {
    try {
      await speechApi.download(spec.id)
    } catch (err) {
      fail(speechErrorMessage(err))
    }
    await load()
  }

  return (
    <div className={cn("flex flex-col gap-2 rounded-xl border bg-card p-3 text-left", selected && "border-primary/60 ring-1 ring-primary/30")}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <span className="truncate text-sm font-medium">{spec.name}</span>
          <p className="mt-0.5 text-xs text-muted-foreground">{spec.description}</p>
        </div>
        {installed && <Check className="size-4 shrink-0 text-emerald-500" />}
      </div>

      <ul className="space-y-0.5 text-[11px] text-muted-foreground">
        {capabilityLines(info, t).map((line) => (
          <li key={line}>• {line}</li>
        ))}
      </ul>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
        <span>{info.totalBytes > 0 ? formatBytes(info.totalBytes) : "—"}</span>
        <span>{t(`voiceLab.fit.${info.fit}`)}</span>
        <span className={cn("inline-flex items-center gap-1", commercial !== true && "font-medium text-amber-600 dark:text-amber-400")}>
          {commercial !== true && <ShieldAlert className="size-3" />}
          {spec.license.name} · {commercial === true ? t("voiceLab.license.commercial") : commercial === false ? t("voiceLab.license.nonCommercial") : t("voiceLab.license.unknown")}
        </span>
        {spec.license.url && (
          <a href={spec.license.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 underline underline-offset-2">
            {t("voiceLab.license.openText")} <ExternalLink className="size-3" />
          </a>
        )}
      </div>
      {spec.license.notes && (
        <p className="rounded-md bg-muted/50 p-2 text-[11px] text-muted-foreground">
          <span className="font-medium">{t("voiceLab.license.notes")}: </span>
          {spec.license.notes}
        </p>
      )}

      {downloading && (
        <div className="space-y-1">
          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary transition-[width]" style={{ width: `${percent}%` }} />
          </div>
          <span className="text-[11px] text-muted-foreground">
            {percent}% · {formatBytes(info.receivedBytes)} / {formatBytes(info.totalBytes)}
          </span>
        </div>
      )}
      {info.error && <p className="text-[11px] text-destructive">{info.error}</p>}

      <div className="flex items-center gap-1.5">
        {downloading ? (
          <Button size="sm" variant="outline" onClick={() => void speechApi.cancelDownload(spec.id)}>
            <X /> {t("voiceLab.cancel")}
          </Button>
        ) : installed ? (
          <>
            {onSelect && !selected && (
              <Button size="sm" variant="secondary" onClick={onSelect}>
                {t("voiceLab.use")}
              </Button>
            )}
            {selected && <span className="text-[11px] text-muted-foreground">{t("voiceLab.inUse")}</span>}
            <Button size="icon-sm" variant="ghost" title={t("voiceLab.remove")} onClick={() => void speechApi.removeModel(spec.id).then(load)}>
              <Trash2 />
            </Button>
          </>
        ) : (
          <Button size="sm" onClick={() => (info.needsAcceptance ? setAccepting(true) : void start())}>
            {info.receivedBytes > 0 ? <Loader2 className="animate-spin" /> : <Download />}
            {info.receivedBytes > 0 ? t("voiceLab.resume") : t("voiceLab.download")}
          </Button>
        )}
      </div>

      <LicenseDialog
        info={info}
        open={accepting}
        onOpenChange={setAccepting}
        onAccept={async () => {
          await speechApi.acceptLicense(spec.id)
          setAccepting(false)
          await start()
        }}
      />
    </div>
  )
}

/** The licence of a model that is not plainly commercial-safe, and the explicit acceptance before its download. */
function LicenseDialog({
  info,
  open,
  onOpenChange,
  onAccept,
}: {
  info: SpeechModelInfo
  open: boolean
  onOpenChange: (open: boolean) => void
  onAccept: () => Promise<void>
}) {
  const { t } = useTranslation()
  const [agreed, setAgreed] = useState(false)
  const [busy, setBusy] = useState(false)
  const { spec } = info
  return (
    <Dialog open={open} onOpenChange={(next) => { onOpenChange(next); if (!next) setAgreed(false) }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("voiceLab.license.acceptTitle", { name: spec.name })}</DialogTitle>
          <DialogDescription>{t("voiceLab.license.acceptBody", { license: spec.license.name })}</DialogDescription>
        </DialogHeader>
        {spec.license.notes && <p className="rounded-md bg-muted/50 p-2 text-xs text-muted-foreground">{spec.license.notes}</p>}
        {spec.license.url && (
          <a href={spec.license.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs underline underline-offset-2">
            {t("voiceLab.license.openText")} <ExternalLink className="size-3" />
          </a>
        )}
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
          <span>{t("voiceLab.license.accept")}</span>
        </label>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("voiceLab.cancel")}
          </Button>
          <Button
            disabled={!agreed || busy}
            onClick={async () => {
              setBusy(true)
              try {
                await onAccept()
              } finally {
                setBusy(false)
                setAgreed(false)
              }
            }}
          >
            {t("voiceLab.license.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
