import { useState } from "react"
import { useTranslation } from "react-i18next"
import { Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/alert-dialog"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { speechApi, speechErrorMessage } from "@/src/lib/speech-ipc"
import { useVoiceStore } from "@/src/stores/voice-store"
import { CloneVoiceDialog } from "./clone-voice-dialog"

/** The cloned voices the person registered: the list, the declaration each one carries, and delete. */
export function VoicesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation()
  const voices = useVoiceStore((s) => s.voices).filter((v) => v.kind === "cloned")
  const load = useVoiceStore((s) => s.load)
  const fail = useVoiceStore((s) => s.fail)
  const [cloning, setCloning] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-h-[85vh] max-w-lg overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t("voiceLab.voices.title")}</DialogTitle>
            <DialogDescription>{t("voiceLab.voices.hint")}</DialogDescription>
          </DialogHeader>
          {voices.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("voiceLab.voices.empty")}</p>
          ) : (
            <ul className="space-y-2">
              {voices.map((voice) => (
                <li key={voice.name} className="flex items-start justify-between gap-2 rounded-lg border p-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{voice.name}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {voice.referenceSeconds ? `${t("voiceLab.voices.reference", { seconds: voice.referenceSeconds })} · ` : ""}
                      {voice.consent ? t("voiceLab.voices.consentOn", { date: new Date(voice.consent.at).toLocaleDateString() }) : ""}
                    </p>
                    {voice.transcript && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">“{voice.transcript}”</p>}
                  </div>
                  <Button size="icon-sm" variant="ghost" title={t("voiceLab.voices.delete")} onClick={() => setPendingDelete(voice.name)}>
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <Button className="self-start" onClick={() => setCloning(true)}>
            <Plus /> {t("voiceLab.voices.clone")}
          </Button>
        </DialogContent>
      </Dialog>

      <CloneVoiceDialog open={cloning} onOpenChange={setCloning} />
      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(next) => !next && setPendingDelete(null)}
        title={t("voiceLab.voices.deleteTitle", { name: pendingDelete ?? "" })}
        description={t("voiceLab.voices.deleteBody")}
        confirmLabel={t("voiceLab.voices.delete")}
        cancelLabel={t("voiceLab.cancel")}
        destructive
        onConfirm={() => {
          const name = pendingDelete
          if (!name) return
          speechApi.deleteVoice(name).then(load, (err) => fail(speechErrorMessage(err)))
        }}
      />
    </>
  )
}
