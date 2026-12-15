import { useTranslation } from "react-i18next"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useVoiceStore } from "@/src/stores/voice-store"
import { SpeechModelCard } from "./speech-model-card"

/** The model manager of the Voice section: every speech model, with what it can do and its licence. */
export function VoiceModelsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation()
  const models = useVoiceStore((s) => s.models)
  const modelId = useVoiceStore((s) => s.modelId)
  const setModel = useVoiceStore((s) => s.setModel)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("voiceLab.models")}</DialogTitle>
          <DialogDescription>{t("voiceLab.modelsHint")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2 sm:grid-cols-2">
          {models.map((info) => (
            <SpeechModelCard key={info.spec.id} info={info} selected={info.spec.id === modelId} onSelect={() => setModel(info.spec.id)} />
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
