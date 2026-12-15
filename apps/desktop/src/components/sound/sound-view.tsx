import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import {
  FileAudio,
  FolderOpen,
  Heart,
  Layers,
  Loader2,
  Music,
  Play,
  Power,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  TriangleAlert,
  X,
  Zap,
} from "lucide-react"
import { SOUND_DEFAULTS, SOUND_MODELS, type SoundRecord, type SoundSetup, type SoundVariant } from "@shared/sound-gen"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { soundApi, soundErrorCode, soundErrorMessage } from "@/src/lib/sound-ipc"
import { useLabStore } from "@/src/stores/lab-store"
import { useSoundStore, type ActiveSoundJob } from "@/src/stores/sound-store"
import { forgetSoundUrl, useSoundUrl } from "./use-sound-url"

const SELECT = "h-8 rounded-md border bg-background px-2 text-xs"
const INPUT = "h-8 rounded-md border bg-background px-2 text-xs"
const DURATIONS = [3, 5, 8, 10, 15, 20, 30]

/**
 * The Music & SFX section: the setup (where the runtime and the weights are), a composer and the
 * history of what was generated. The page never knows which runtime runs; the setup points at one
 * and the adapter behind it is sa3.cpp.
 */
export function SoundView() {
  const { t } = useTranslation()
  const setup = useSoundStore((s) => s.setup)
  const history = useSoundStore((s) => s.history)
  const jobs = useSoundStore((s) => s.jobs)
  const error = useSoundStore((s) => s.error)
  const { load, subscribe, setSetup, startJob, fail, dismissError } = useSoundStore.getState()

  const [prompt, setPrompt] = useState("")
  const [negative, setNegative] = useState("")
  const [duration, setDuration] = useState<number>(SOUND_DEFAULTS.durationSeconds)
  const [steps, setSteps] = useState<number>(SOUND_DEFAULTS.steps)
  const [seed, setSeed] = useState("")
  const [cfg, setCfg] = useState("")
  const [advanced, setAdvanced] = useState(false)
  const [showSetup, setShowSetup] = useState(false)
  const [engine, setEngine] = useState<{ running: boolean }>({ running: false })

  useEffect(() => {
    void load()
    return subscribe()
  }, [load, subscribe])

  // The engine light: the runtime process exists only while a generation runs.
  useEffect(() => {
    let alive = true
    const poll = () => void soundApi.status().then((s) => alive && setEngine(s), () => undefined)
    poll()
    const timer = setInterval(poll, 4000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [])

  const ready = Boolean(setup?.ready)
  const busy = jobs.length > 0
  const canGenerate = ready && !busy && prompt.trim().length > 0

  const submit = async () => {
    if (!canGenerate) return
    try {
      const { jobId } = await soundApi.generate({
        prompt,
        negativePrompt: negative.trim() || undefined,
        durationSeconds: duration,
        steps,
        seed: seed.trim() !== "" && Number.isFinite(Number(seed)) ? Math.trunc(Number(seed)) : undefined,
        cfgScale: cfg.trim() !== "" && Number.isFinite(Number(cfg)) ? Number(cfg) : undefined,
      })
      startJob(jobId, prompt)
    } catch (err) {
      const code = soundErrorCode(err)
      fail(
        code === "setup"
          ? t("soundLab.notice.setup")
          : code === "busy"
            ? t("soundLab.notice.busy")
            : soundErrorMessage(err),
      )
    }
  }

  const variantName = SOUND_MODELS.find((m) => m.id === setup?.variant)?.name ?? ""

  return (
    <div className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b px-4 pb-2 pt-4">
        <span className="flex-1" />
        <span
          className={cn(
            "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px]",
            engine.running ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "text-muted-foreground",
          )}
          title={t("soundLab.engine.freeHint")}
        >
          <Zap className="size-3" /> {engine.running ? t("soundLab.engine.running") : t("soundLab.engine.idle")}
        </span>
        {engine.running && (
          <Button
            size="xs"
            variant="ghost"
            title={t("soundLab.engine.freeHint")}
            onClick={() => void soundApi.stop().then(() => setEngine({ running: false }))}
          >
            {t("soundLab.engine.free")}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => setShowSetup((v) => !v)}>
          <Layers /> {t("soundLab.setup.button")}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void useLabStore.getState().deactivate("sounds")}>
          <Power /> {t("soundLab.turnOff")}
        </Button>
      </div>

      {error && (
        <div className="flex items-start gap-2 border-b bg-destructive/10 px-4 py-2 text-xs text-destructive">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span className="flex-1 whitespace-pre-wrap">{error}</span>
          <Button size="icon-xs" variant="ghost" onClick={dismissError} aria-label={t("soundLab.dismiss")}>
            <X />
          </Button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {(!ready || showSetup) && (
          <SetupCard setup={setup} onSetup={setSetup} onClose={ready ? () => setShowSetup(false) : undefined} />
        )}

        {ready && jobs.length === 0 && history.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">{t("soundLab.empty")}</p>
        ) : (
          <ul className="mx-auto max-w-3xl space-y-2">
            {jobs.map((job) => (
              <JobRow key={job.jobId} job={job} />
            ))}
            {history.map((record) => (
              <RecordRow key={record.id} record={record} onReuse={() => setPrompt(record.prompt)} />
            ))}
          </ul>
        )}
      </div>

      {ready && (
        <div className="space-y-2 border-t bg-background px-4 py-3">
          <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              <Music className="size-3" /> {variantName}
            </span>
            <select className={SELECT} value={duration} onChange={(e) => setDuration(Number(e.target.value))} aria-label={t("soundLab.duration")}>
              {DURATIONS.map((d) => (
                <option key={d} value={d}>
                  {t("soundLab.seconds", { count: d })}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
              {t("soundLab.steps")}
              <input
                className={cn(INPUT, "w-14")}
                type="number"
                min={1}
                max={SOUND_DEFAULTS.maxSteps}
                value={steps}
                onChange={(e) => setSteps(Math.min(SOUND_DEFAULTS.maxSteps, Math.max(1, Number(e.target.value) || 1)))}
              />
            </label>
            <Button size="xs" variant="ghost" onClick={() => setAdvanced((v) => !v)}>
              {t("soundLab.advanced")}
            </Button>
            <span className="ml-auto text-[11px] text-muted-foreground">
              {prompt.length}/{SOUND_DEFAULTS.maxPrompt}
            </span>
          </div>

          {advanced && (
            <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-2">
              <input
                className={cn(INPUT, "min-w-0 flex-1")}
                placeholder={t("soundLab.negativePlaceholder")}
                value={negative}
                onChange={(e) => setNegative(e.target.value)}
              />
              <input className={cn(INPUT, "w-24")} placeholder={t("soundLab.seedPlaceholder")} value={seed} onChange={(e) => setSeed(e.target.value)} />
              <input className={cn(INPUT, "w-20")} placeholder={t("soundLab.cfgPlaceholder")} value={cfg} onChange={(e) => setCfg(e.target.value)} />
            </div>
          )}

          <div className="mx-auto flex max-w-3xl items-end gap-2">
            <Textarea
              rows={2}
              className="min-h-0 flex-1 resize-none"
              placeholder={t("soundLab.promptPlaceholder")}
              value={prompt}
              maxLength={SOUND_DEFAULTS.maxPrompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void submit()
              }}
            />
            <Button disabled={!canGenerate} onClick={() => void submit()}>
              {busy ? <Loader2 className="animate-spin" /> : <Sparkles />} {t("soundLab.generate")}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

/** Where the runtime and the weights are: two paths and the variant. */
function SetupCard({ setup, onSetup, onClose }: { setup: SoundSetup | null; onSetup: (setup: SoundSetup) => void; onClose?: () => void }) {
  const { t } = useTranslation()
  const [picking, setPicking] = useState<"binary" | "models" | null>(null)

  const pick = async (kind: "binary" | "models") => {
    setPicking(kind)
    try {
      onSetup(kind === "binary" ? await soundApi.pickBinary() : await soundApi.pickModelsDir())
    } finally {
      setPicking(null)
    }
  }

  const setVariant = async (variant: string) => {
    onSetup(await soundApi.setVariant(variant as SoundVariant))
  }

  return (
    <div className="mx-auto mb-6 max-w-2xl space-y-3">
      <div>
        <h2 className="text-base font-semibold">{t("soundLab.setup.title")}</h2>
        <p className="text-sm text-muted-foreground">{t("soundLab.setup.body")}</p>
        <p className="text-xs text-muted-foreground">{t("soundLab.setup.local")}</p>
      </div>
      <div className="space-y-2 rounded-md border p-3 text-xs">
        <div className="flex items-center gap-2">
          <FileAudio className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate" title={setup?.binaryPath ?? undefined}>
            {setup?.binaryPath ?? t("soundLab.setup.notChosen")}
          </span>
          <Button size="xs" variant="ghost" disabled={picking !== null} onClick={() => void pick("binary")}>
            <FolderOpen /> {t("soundLab.setup.chooseBinary")}
          </Button>
        </div>
        <div className="flex items-center gap-2">
          <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate" title={setup?.modelsDir ?? undefined}>
            {setup?.modelsDir ?? t("soundLab.setup.notChosen")}
          </span>
          <Button size="xs" variant="ghost" disabled={picking !== null} onClick={() => void pick("models")}>
            <FolderOpen /> {t("soundLab.setup.chooseModels")}
          </Button>
        </div>
        <div className="flex items-center gap-2">
          <Music className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="flex-1">{t("soundLab.setup.model")}</span>
          <select className={SELECT} value={setup?.variant ?? "small-sfx"} onChange={(e) => void setVariant(e.target.value)}>
            {SOUND_MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      {setup && setup.missing.length > 0 && (
        <div className="flex flex-wrap gap-1 text-[11px]">
          {setup.missing.map((issue) => (
            <span key={issue} className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-600 dark:text-amber-400">
              {t(`soundLab.setup.missing.${issue}`)}
            </span>
          ))}
        </div>
      )}
      {onClose && (
        <Button size="sm" variant="ghost" onClick={onClose}>
          {t("soundLab.setup.close")}
        </Button>
      )}
    </div>
  )
}

function JobRow({ job }: { job: ActiveSoundJob }) {
  const { t } = useTranslation()
  const stage = job.stage === "loading" ? t("soundLab.job.loading") : job.stage === "generating" ? t("soundLab.job.generating") : t("soundLab.job.queued")
  return (
    <li className="rounded-md border border-dashed p-3">
      <div className="flex items-center gap-2 text-sm">
        <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{job.prompt}</span>
        <span className="shrink-0 text-[11px] text-muted-foreground">{stage}</span>
        <Button size="icon-xs" variant="ghost" onClick={() => void soundApi.cancel(job.jobId)} aria-label={t("soundLab.cancel")}>
          <X />
        </Button>
      </div>
    </li>
  )
}

function RecordRow({ record, onReuse }: { record: SoundRecord; onReuse: () => void }) {
  const { t } = useTranslation()
  const [playing, setPlaying] = useState(false)
  const url = useSoundUrl(record.id, playing)
  const patchRecord = useSoundStore((s) => s.patchRecord)
  const dropRecord = useSoundStore((s) => s.dropRecord)

  const toggleFavorite = async () => {
    const updated = await soundApi.favorite(record.id, !record.favorite)
    if (updated) patchRecord(updated)
  }

  const remove = async () => {
    await soundApi.remove(record.id)
    forgetSoundUrl(record.id)
    dropRecord(record.id)
  }

  return (
    <li className="rounded-md border p-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-sm">{record.prompt}</p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {(record.durationMs / 1000).toFixed(1)}s ·{" "}
            {t("soundLab.meta", { steps: record.steps, seed: record.seed, time: (record.genMs / 1000).toFixed(1) })} ·{" "}
            {new Date(record.createdAt).toLocaleString()}
          </p>
        </div>
        <Button size="icon-xs" variant="ghost" onClick={() => setPlaying((v) => !v)} aria-label={playing ? t("soundLab.stop") : t("soundLab.play")}>
          {playing ? <Square /> : <Play />}
        </Button>
        <Button size="icon-xs" variant="ghost" onClick={() => void toggleFavorite()} aria-label={t("soundLab.favorite")}>
          <Heart className={cn("size-3.5", record.favorite && "fill-current text-rose-500")} />
        </Button>
        <Button size="icon-xs" variant="ghost" onClick={onReuse} aria-label={t("soundLab.reuse")}>
          <RotateCcw />
        </Button>
        <Button size="icon-xs" variant="ghost" onClick={() => void remove()} aria-label={t("soundLab.delete")}>
          <Trash2 />
        </Button>
      </div>
      {playing &&
        (url ? (
          <audio className="mt-2 h-8 w-full" src={url} controls autoPlay onEnded={() => setPlaying(false)} />
        ) : (
          <div className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground">
            <Loader2 className="size-3 animate-spin" /> {t("soundLab.loadingAudio")}
          </div>
        ))}
    </li>
  )
}
