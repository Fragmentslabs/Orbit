import { useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { Download, Heart, Layers, Loader2, Mic2, Play, Power, Square, Trash2, TriangleAlert, TextCursorInput, X, Zap } from "lucide-react"
import type { SpeechRecord } from "@shared/voice-gen"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { pickableLanguages } from "@/src/lib/voice-file"
import { speechApi, speechErrorCode, speechErrorMessage } from "@/src/lib/speech-ipc"
import { useLabStore } from "@/src/stores/lab-store"
import { useVoiceStore, type ActiveSpeechJob } from "@/src/stores/voice-store"
import { SpeechModelCard } from "./speech-model-card"
import { forgetSpeechUrl, speechUrl, useSpeechUrl } from "./use-speech-url"
import { VoiceModelsDialog } from "./voice-models-dialog"
import { VoicesDialog } from "./voices-dialog"

const RECOMMENDED_ID = "audio8-realistic-air-q8"
const MAX_TEXT = 2000
const SELECT = "h-8 rounded-md border bg-background px-2 text-xs"

/**
 * The Voice section: a history of what was spoken, a composer at the bottom, the model manager and
 * the cloned voices. The page never knows which runtime runs; it shows what the model list says
 * and offers only what the active model declares it can do (cloning, voice design, tags).
 */
export function VoiceView() {
  const { t } = useTranslation()
  const { models, voices, history, jobs, error, loaded, modelId, voice } = useVoiceStore()
  const { load, subscribe, setModel, setVoice, startJob, fail, dismissError } = useVoiceStore.getState()

  const [text, setText] = useState("")
  const [language, setLanguage] = useState("auto")
  const [instruct, setInstruct] = useState("")
  const [seed, setSeed] = useState("")
  const [temperature, setTemperature] = useState<number | null>(null)
  const [advanced, setAdvanced] = useState(false)
  const [managingModels, setManagingModels] = useState(false)
  const [managingVoices, setManagingVoices] = useState(false)
  const [engine, setEngine] = useState<{ running: boolean; modelId?: string }>({ running: false })

  useEffect(() => {
    void load()
    return subscribe()
  }, [load, subscribe])

  // The engine light: running while a model is in memory, stopped when idle.
  useEffect(() => {
    let alive = true
    const poll = () => void speechApi.status().then((s) => alive && setEngine(s), () => undefined)
    poll()
    const timer = setInterval(poll, 4000)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [])

  const installed = models.filter((m) => m.state === "installed")
  const current = models.find((m) => m.spec.id === modelId)
  const speech = current?.spec.speech
  const needsSetup = loaded && installed.length === 0
  const cloned = voices.filter((v) => v.kind === "cloned")
  const languages = speech ? pickableLanguages(speech.languages) : []
  const busy = jobs.length > 0
  const canSpeak = Boolean(current && current.state === "installed" && text.trim() && text.length <= MAX_TEXT)

  const submit = async () => {
    if (!current || !canSpeak) return
    const designing = Boolean(speech?.voiceDesign && instruct.trim())
    try {
      const { jobId } = await speechApi.synthesize({
        modelId: current.spec.id,
        text,
        voice: speech?.clone && !designing ? voice : "default",
        language: language === "auto" ? undefined : language,
        instruct: designing ? instruct.trim() : undefined,
        seed: seed.trim() !== "" && Number.isFinite(Number(seed)) ? Math.trunc(Number(seed)) : undefined,
        temperature: temperature ?? undefined,
      })
      startJob(jobId, text)
    } catch (err) {
      const code = speechErrorCode(err)
      fail(code === "engine-unavailable" ? t("voiceLab.notice.engine") : speechErrorMessage(err))
    }
  }

  const insertTag = (tag: string) => setText((value) => `${value}${value && !value.endsWith(" ") ? " " : ""}${tag} `)

  const sorted = useMemo(() => history, [history])

  return (
    <div className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b px-4 pb-2 pt-4">
        <span className="flex-1" />
        <span
          className={cn("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px]", engine.running ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" : "text-muted-foreground")}
          title={t("voiceLab.engine.freeHint")}
        >
          <Zap className="size-3" /> {engine.running ? t("voiceLab.engine.running") : t("voiceLab.engine.idle")}
        </span>
        {engine.running && (
          <Button size="xs" variant="ghost" title={t("voiceLab.engine.freeHint")} onClick={() => void speechApi.stop().then(() => setEngine({ running: false }))}>
            {t("voiceLab.engine.free")}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => setManagingVoices(true)}>
          <Mic2 /> {t("voiceLab.voices.manage")}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setManagingModels(true)}>
          <Layers /> {t("voiceLab.models")}
        </Button>
        <Button size="sm" variant="ghost" title={t("voiceLab.turnOffHint")} onClick={() => void useLabStore.getState().deactivate("voice")}>
          <Power /> {t("voiceLab.turnOff")}
        </Button>
      </div>

      {error && (
        <div className="flex items-start gap-2 border-b bg-destructive/10 px-4 py-2 text-xs text-destructive">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span className="flex-1 whitespace-pre-wrap">{error}</span>
          <Button size="icon-xs" variant="ghost" onClick={dismissError} aria-label={t("imageStudio.dismiss")}>
            <X />
          </Button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {needsSetup && (
          <div className="mx-auto mb-6 max-w-2xl space-y-3">
            <div>
              <h2 className="text-base font-semibold">{t("voiceLab.setup.title")}</h2>
              <p className="text-sm text-muted-foreground">{t("voiceLab.setup.body")}</p>
              <p className="text-xs text-muted-foreground">{t("voiceLab.setup.canWrite")}</p>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {models.map((info) => (
                <div key={info.spec.id} className="relative">
                  {info.spec.id === RECOMMENDED_ID && (
                    <span className="absolute right-2 top-2 z-10 rounded bg-primary/15 px-1.5 py-px text-[10px] font-semibold uppercase text-primary">{t("voiceLab.recommended")}</span>
                  )}
                  <SpeechModelCard info={info} />
                </div>
              ))}
            </div>
          </div>
        )}

        {jobs.length === 0 && sorted.length === 0 && !needsSetup ? (
          <p className="py-10 text-center text-sm text-muted-foreground">{t("voiceLab.empty")}</p>
        ) : (
          <ul className="mx-auto max-w-3xl space-y-2">
            {jobs.map((job) => (
              <JobRow key={job.jobId} job={job} />
            ))}
            {sorted.map((record) => (
              <RecordRow
                key={record.id}
                record={record}
                modelName={models.find((m) => m.spec.id === record.modelId)?.spec.name ?? record.modelId}
                onReuse={() => setText(record.text)}
              />
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2 border-t bg-background px-4 py-3">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-2">
          <select className={SELECT} value={modelId ?? ""} onChange={(e) => setModel(e.target.value)} aria-label={t("voiceLab.model")}>
            {models.map((m) => (
              <option key={m.spec.id} value={m.spec.id} disabled={m.state !== "installed"}>
                {m.spec.name}
                {m.state !== "installed" ? ` · ${t("voiceLab.download").toLowerCase()}` : ""}
              </option>
            ))}
          </select>
          {speech?.clone && (
            <select className={SELECT} value={voice} onChange={(e) => setVoice(e.target.value)} aria-label={t("voiceLab.voice")} disabled={Boolean(speech.voiceDesign && instruct.trim())}>
              <option value="default">{t("voiceLab.defaultVoice")}</option>
              {cloned.map((v) => (
                <option key={v.name} value={v.name}>
                  {v.name} · {t("voiceLab.cloned")}
                </option>
              ))}
            </select>
          )}
          {languages.length > 0 && (
            <select className={SELECT} value={language} onChange={(e) => setLanguage(e.target.value)} aria-label={t("voiceLab.language")}>
              <option value="auto">{t("voiceLab.language")}: {t("voiceLab.languageAuto")}</option>
              {languages.map((l) => (
                <option key={l} value={l}>
                  {l}
                  {speech && !speech.verifiedLanguages.includes(l) ? " *" : ""}
                </option>
              ))}
            </select>
          )}
          {speech && (speech.controls.temperature || true) && (
            <Button size="xs" variant="ghost" onClick={() => setAdvanced((v) => !v)}>
              {t("voiceLab.advanced")}
            </Button>
          )}
          <span className="ml-auto text-[11px] text-muted-foreground">{t("voiceLab.charCount", { count: text.length, max: MAX_TEXT })}</span>
        </div>

        {speech && speech.nonVerbalTags.length > 0 && (
          <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-1">
            <span className="text-[11px] text-muted-foreground">{t("voiceLab.insertTag")}:</span>
            {speech.nonVerbalTags.map((tag) => (
              <button key={tag} type="button" onClick={() => insertTag(tag)} className="rounded border bg-muted/40 px-1.5 py-px font-mono text-[10px] hover:bg-muted">
                {tag}
              </button>
            ))}
          </div>
        )}

        {speech?.voiceDesign && (
          <div className="mx-auto max-w-3xl">
            <input
              value={instruct}
              onChange={(e) => setInstruct(e.target.value)}
              placeholder={`${t("voiceLab.instruct")}: ${t("voiceLab.instructPlaceholder")}`}
              className="h-8 w-full rounded-md border bg-background px-2 text-xs"
              aria-label={t("voiceLab.instruct")}
            />
            {instruct.trim() && <p className="mt-0.5 text-[10px] text-muted-foreground">{t("voiceLab.instructHint")}</p>}
          </div>
        )}

        {advanced && speech && (
          <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-3 text-xs">
            <label className="flex items-center gap-1.5">
              {t("voiceLab.seed")}
              <input value={seed} onChange={(e) => setSeed(e.target.value.replace(/[^0-9]/g, ""))} placeholder={t("voiceLab.seedHint")} className="h-7 w-40 rounded-md border bg-background px-2" inputMode="numeric" />
            </label>
            {speech.controls.temperature && (
              <label className="flex items-center gap-1.5">
                {t("voiceLab.temperature")} {(temperature ?? speech.controls.temperature.default).toFixed(1)}
                <input
                  type="range"
                  min={speech.controls.temperature.min}
                  max={speech.controls.temperature.max}
                  step={0.1}
                  value={temperature ?? speech.controls.temperature.default}
                  onChange={(e) => setTemperature(Number(e.target.value))}
                />
              </label>
            )}
          </div>
        )}

        <div className="mx-auto flex max-w-3xl items-end gap-2">
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, MAX_TEXT))}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                void submit()
              }
            }}
            placeholder={t("voiceLab.placeholder")}
            rows={3}
            className="min-h-16 flex-1 resize-none"
          />
          {busy ? (
            <Button variant="destructive" onClick={() => jobs.forEach((j) => void speechApi.cancel(j.jobId))}>
              <Square /> {t("voiceLab.stop")}
            </Button>
          ) : (
            <Button onClick={() => void submit()} disabled={!canSpeak}>
              <Play /> {t("voiceLab.generate")}
            </Button>
          )}
        </div>
      </div>

      <VoiceModelsDialog open={managingModels} onOpenChange={setManagingModels} />
      <VoicesDialog open={managingVoices} onOpenChange={setManagingVoices} />
    </div>
  )
}

function JobRow({ job }: { job: ActiveSpeechJob }) {
  const { t } = useTranslation()
  return (
    <li className="flex items-center gap-3 rounded-xl border border-dashed bg-muted/30 p-3">
      <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="text-xs">{t(`voiceLab.job.${job.stage === "queued" ? "queued" : job.stage === "synthesizing" ? "synthesizing" : "loading"}`)}</p>
        <p className="line-clamp-1 text-[11px] text-muted-foreground">{job.text}</p>
      </div>
      <Button size="xs" variant="ghost" onClick={() => void speechApi.cancel(job.jobId)}>
        {t("voiceLab.cancel")}
      </Button>
    </li>
  )
}

function RecordRow({ record, modelName, onReuse }: { record: SpeechRecord; modelName: string; onReuse: () => void }) {
  const { t } = useTranslation()
  const load = useVoiceStore((s) => s.load)
  const [wanted, setWanted] = useState(false)
  const url = useSpeechUrl(record.id, wanted)

  const save = async () => {
    const href = await speechUrl(record.id)
    const link = document.createElement("a")
    link.href = href
    link.download = `${record.text.slice(0, 40).replace(/[^\p{L}\p{N}]+/gu, "_") || "voice"}.wav`
    link.click()
  }

  return (
    <li className="space-y-2 rounded-xl border bg-card p-3">
      <p className="text-sm">{record.text}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
        <span>{modelName}</span>
        <span>{record.voice === "default" ? t("voiceLab.defaultVoice") : record.voice}</span>
        <span>{t("voiceLab.history.seconds", { seconds: (record.durationMs / 1000).toFixed(1) })}</span>
        <span>{t("voiceLab.history.made", { seconds: (record.synthMs / 1000).toFixed(0) })}</span>
        {record.origin === "chat" && <span className="rounded bg-muted px-1">{t("voiceLab.history.fromChat")}</span>}
      </div>
      <div className="flex items-center gap-1.5">
        {url ? (
          <audio src={url} controls autoPlay className="h-8 flex-1" />
        ) : (
          <Button size="sm" variant="secondary" onClick={() => setWanted(true)}>
            {wanted ? <Loader2 className="animate-spin" /> : <Play />} {t("voiceLab.history.play")}
          </Button>
        )}
        <span className="flex-1" />
        <Button size="icon-sm" variant="ghost" title={t("voiceLab.history.reuse")} onClick={onReuse}>
          <TextCursorInput />
        </Button>
        <Button size="icon-sm" variant="ghost" title={record.favorite ? t("voiceLab.history.unfavorite") : t("voiceLab.history.favorite")} onClick={() => void speechApi.favorite(record.id, !record.favorite).then(load)}>
          <Heart className={record.favorite ? "fill-rose-500 text-rose-500" : undefined} />
        </Button>
        <Button size="icon-sm" variant="ghost" title={t("voiceLab.history.save")} onClick={() => void save()}>
          <Download />
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          title={t("voiceLab.history.delete")}
          onClick={() =>
            void speechApi.remove(record.id).then(() => {
              forgetSpeechUrl(record.id)
              return load()
            })
          }
        >
          <Trash2 />
        </Button>
      </div>
    </li>
  )
}
