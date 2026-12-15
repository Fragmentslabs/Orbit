import { useTranslation } from "react-i18next"
import { FileJson } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { imageApi } from "@/src/lib/image-ipc"
import { useImageStore } from "@/src/stores/image-store"
import { ModelCard } from "./model-card"

/** The model manager: every generator and upscaler, with its state, plus the custom-models hint. */
export function ModelsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation()
  const models = useImageStore((s) => s.models)
  const problems = useImageStore((s) => s.problems)
  const generatorId = useImageStore((s) => s.generatorId)
  const upscalerId = useImageStore((s) => s.upscalerId)
  const setGenerator = useImageStore((s) => s.setGenerator)
  const setUpscaler = useImageStore((s) => s.setUpscaler)
  const load = useImageStore((s) => s.load)

  const section = (kind: "generator" | "upscaler", title: string) => (
    <section className="space-y-2">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        {models
          .filter((m) => m.spec.kind === kind)
          .map((info) => (
            <ModelCard
              key={info.spec.id}
              info={info}
              selected={info.spec.id === (kind === "generator" ? generatorId : upscalerId)}
              onSelect={() => (kind === "generator" ? setGenerator(info.spec.id) : setUpscaler(info.spec.id))}
            />
          ))}
      </div>
    </section>
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("imageStudio.models")}</DialogTitle>
          <DialogDescription>{t("imageStudio.modelsHint")}</DialogDescription>
        </DialogHeader>
        {section("generator", t("imageStudio.generators"))}
        {section("upscaler", t("imageStudio.upscalers"))}
        <div className="space-y-1.5 rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
          <p>{t("imageStudio.customHint")}</p>
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              const file = await imageApi.customModelsFile()
              await navigator.clipboard.writeText(file).catch(() => undefined)
              await load()
            }}
          >
            <FileJson /> {t("imageStudio.copyCustomPath")}
          </Button>
          {problems.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-4 text-destructive">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
