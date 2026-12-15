import { useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { ArrowUp, AtSign, ChevronDown, Cpu, Gauge, Gem, ImagePlus, Images, Loader2, Palette, Settings2, SlidersHorizontal, Sparkles, X, Zap } from "lucide-react"
import type { ImageAspect, ImageModelInfo, ImageRecord } from "@shared/image-gen"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { Switch } from "@/components/ui/switch"
import { ModelField } from "@/src/components/model-field"
import { ImageModelPicker } from "./image-model-picker"
import { cn } from "@/lib/utils"
import {
  IMAGE_STYLES,
  PROMPT_STRENGTHS,
  REFERENCE_ROLES,
  REFERENCE_STRENGTHS,
  type PromptStrength,
  type ReferenceRole,
  type ReferenceStrength,
} from "@/src/lib/image-edit"
import { imageFilesOf } from "@/src/lib/image-file"
import { ASPECTS } from "@/src/lib/image-sizes"
import { useImageUrl } from "./use-image-url"

export const MAX_BATCH = 4

/** A little rectangle drawn at the proportion of the aspect ratio, so the choice is visual. */
function AspectGlyph({ aspect }: { aspect: ImageAspect }) {
  const [w, h] = aspect.split(":").map(Number)
  const long = 12
  const width = w >= h ? long : Math.round((long * w) / h)
  const height = w >= h ? Math.round((long * h) / w) : long
  return (
    <span className="flex size-3.5 shrink-0 items-center justify-center">
      <span className="rounded-[2px] border-[1.5px] border-current" style={{ width, height }} />
    </span>
  )
}

/** Draft, then each step up in detail: the icon says "faster" to "finer". */
const SIZE_ICONS = [Zap, Gauge, Gem]

function SizeIcon({ index }: { index: number }) {
  const Icon = SIZE_ICONS[Math.max(0, Math.min(index, SIZE_ICONS.length - 1))]
  return <Icon />
}

const QUIET = "border-transparent bg-transparent dark:bg-transparent"

export interface ComposerProps {
  /** `create`: the gallery's composer. `edit`: the one under the editor (no size, no count, no attachments). */
  variant?: "create" | "edit"
  generators: ImageModelInfo[]
  generatorId: string | null
  onGenerator: (id: string) => void
  prompt: string
  onPrompt: (value: string) => void
  placeholder?: string
  negative: string
  onNegative: (value: string) => void
  /** The model supports a negative prompt. */
  showNegative: boolean
  aspect: ImageAspect
  onAspect: (aspect: ImageAspect) => void
  /** Longest side options, ascending, and the chosen one. */
  sizes: number[]
  side: number
  onSide: (side: number) => void
  count: number
  onCount: (count: number) => void
  styleId: string | null
  onStyle: (id: string | null) => void
  improve: {
    on: boolean
    onChange: (on: boolean) => void
    /** Name of the chat model that writes, or null when there is none. */
    writerName: string | null
    /** The model the person picked for this, or null to follow the chat's. */
    chosen: { providerId: string; modelId: string } | null
    onChoose: (model: { providerId: string; modelId: string } | null) => void
  }
  /** Easy controls for how the result is made; the editor under a picture has none. */
  advanced?: {
    variety: boolean
    onVariety: (on: boolean) => void
    /** Null when the model has no guidance to tune (distilled ones). */
    promptStrength: PromptStrength | null
    onPromptStrength: (level: PromptStrength) => void
    referenceStrength: ReferenceStrength
    onReferenceStrength: (level: ReferenceStrength) => void
    /** The step choices of the chosen model (fixed points around its own default). */
    steps: {
      options: number[]
      value: number
      modelDefault: number
      onChange: (steps: number) => void
    }
  }
  /** Pictures attached (first = edited, others = references). */
  attachments?: {
    items: ImageRecord[]
    max: number
    /** What each is for; null when the model takes a single picture (nothing to tell apart). */
    roles: Record<string, ReferenceRole> | null
    onRole: (id: string, role: ReferenceRole) => void
    /** Puts "@N" in the prompt so the text can name this picture. */
    onMention: (index: number) => void
    onAdd: (files: File[]) => void
    onRemove: (id: string) => void
  }
  /** Why the request cannot be sent (shown under the box), besides an empty prompt. */
  blocker?: string | null
  canSubmit: boolean
  /** Working: improving the prompt or jobs in the queue. */
  busy: boolean
  /** Writing the prompt right now. */
  improving: boolean
  /** Seconds one image takes, when known. */
  estimate: number | null
  onSubmit: () => void
  onManage: () => void
  /** The model that gets the "Recommended" badge in the list. */
  recommendedId?: string
}

function Chip({
  record,
  index,
  role,
  onRole,
  onMention,
  onRemove,
}: {
  record: ImageRecord
  index: number
  /** Undefined = the model takes one picture, so there is no role to choose. */
  role?: ReferenceRole
  onRole: (role: ReferenceRole) => void
  onMention: () => void
  onRemove: () => void
}) {
  const { t } = useTranslation()
  const url = useImageUrl(record.id)
  return (
    <span className="flex w-16 shrink-0 flex-col gap-0.5">
      <span className="group relative size-16 overflow-hidden rounded-lg border bg-muted">
        {url && <img src={url} alt="" className="size-full object-cover" />}
        <span className="absolute left-1 top-1 flex size-4 items-center justify-center rounded-full bg-black/70 text-[10px] font-medium text-white">
          {index + 1}
        </span>
        <button
          type="button"
          onClick={onRemove}
          className="absolute right-0.5 top-0.5 hidden rounded-full bg-black/70 p-0.5 text-white group-hover:block"
          aria-label={t("imageStudio.remove")}
        >
          <X className="size-3" />
        </button>
        <button
          type="button"
          onClick={onMention}
          className="absolute inset-x-0 bottom-0 hidden items-center justify-center gap-0.5 bg-black/70 py-0.5 text-[10px] text-white group-hover:flex"
          title={t("imageStudio.mention", { n: index + 1 })}
        >
          <AtSign className="size-2.5" />
          {index + 1}
        </button>
      </span>
      {role !== undefined && (
        <Select value={role} onValueChange={(v) => v && onRole(v as ReferenceRole)}>
          <SelectTrigger size="sm" className="h-5 w-full gap-0 border-transparent bg-muted/60 px-1 text-[10px] dark:bg-muted/60 [&>svg:last-child]:hidden" aria-label={t("imageStudio.role.label")}>
            <SelectValue>
              <span className="truncate">{t(`imageStudio.role.${role}`)}</span>
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {REFERENCE_ROLES.map((r) => (
              <SelectItem key={r} value={r}>
                {t(`imageStudio.role.${r}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </span>
  )
}

/**
 * The prompt box, in the shape of the chat composer: the text grows as it is typed, Enter sends,
 * Shift+Enter breaks the line. Under it, one compact picker per setting. Pictures can be
 * dropped, pasted or added with the button, and "Improve" has the chat model write the prompt.
 */
export function Composer(props: ComposerProps) {
  const { t } = useTranslation()
  const fileRef = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  // The model list opens as its own dialog: the settings popover must not close under it.
  const [writerOpen, setWriterOpen] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const { generators, generatorId, sizes, side, aspect, count, attachments } = props
  const edit = props.variant === "edit"
  const style = IMAGE_STYLES.find((s) => s.id === props.styleId)
  const full = attachments ? attachments.items.length >= attachments.max : true

  const addFiles = (files: File[]) => {
    if (attachments && files.length > 0) attachments.onAdd(files)
  }

  return (
    <div className="border-t p-3">
      <div
        className={cn(
          "mx-auto flex max-w-3xl flex-col gap-1.5 rounded-2xl border bg-card p-2 shadow-sm focus-within:border-ring/50",
          over && "border-primary ring-2 ring-primary/30",
        )}
        onDragOver={(e) => {
          if (attachments && Array.from(e.dataTransfer.types).includes("Files")) {
            e.preventDefault()
            setOver(true)
          }
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          setOver(false)
          const files = imageFilesOf(e.dataTransfer)
          if (files.length > 0) {
            e.preventDefault()
            addFiles(files)
          }
        }}
      >
        {attachments && attachments.items.length > 0 && (
          <div className="flex gap-2 overflow-x-auto px-1 pt-1">
            {attachments.items.map((record, index) => (
              <Chip
                key={record.id}
                record={record}
                index={index}
                role={attachments.roles ? (attachments.roles[record.id] ?? "reference") : undefined}
                onRole={(role) => attachments.onRole(record.id, role)}
                onMention={() => attachments.onMention(index)}
                onRemove={() => attachments.onRemove(record.id)}
              />
            ))}
          </div>
        )}
        <textarea
          value={props.prompt}
          onChange={(e) => props.onPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return
            e.preventDefault()
            if (props.canSubmit) props.onSubmit()
          }}
          onPaste={(e) => {
            const files = imageFilesOf(e.clipboardData)
            if (files.length > 0) {
              e.preventDefault()
              addFiles(files)
            }
          }}
          rows={1}
          autoFocus={edit}
          placeholder={over ? t("imageStudio.dropHere") : (props.placeholder ?? t("imageStudio.promptPlaceholder"))}
          className="field-sizing-content max-h-48 min-h-9 w-full resize-none bg-transparent px-2 py-1.5 text-sm leading-6 outline-none placeholder:text-muted-foreground/70"
        />
        {props.showNegative && (
          <input
            value={props.negative}
            onChange={(e) => props.onNegative(e.target.value)}
            placeholder={t("imageStudio.negativePlaceholder")}
            className="mx-1 h-7 rounded-md bg-muted/40 px-2 text-xs outline-none placeholder:text-muted-foreground/70"
          />
        )}
        <div className="flex flex-wrap items-center gap-1">
          {attachments && (
            <>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(e) => {
                  addFiles(Array.from(e.target.files ?? []))
                  e.target.value = ""
                }}
              />
              <Button
                size="icon-sm"
                variant="ghost"
                disabled={full && attachments.max <= attachments.items.length}
                onClick={() => fileRef.current?.click()}
                aria-label={t("imageStudio.attach")}
                title={t("imageStudio.attach")}
              >
                <ImagePlus />
              </Button>
            </>
          )}

          <ImageModelPicker
            models={generators}
            value={generatorId}
            recommendedId={props.recommendedId}
            onSelect={props.onGenerator}
            onManage={props.onManage}
            trigger={(chosen) => (
              <>
                <Cpu />
                <span className="truncate">{chosen?.spec.name ?? t("imageStudio.model")}</span>
                <ChevronDown className="size-3 opacity-60" />
              </>
            )}
          />

          {!edit && (
            <>
              <Select value={aspect} onValueChange={(v) => v && props.onAspect(v as ImageAspect)}>
                <SelectTrigger size="sm" className={QUIET} aria-label={t("imageStudio.aspect")}>
                  <SelectValue>
                    <AspectGlyph aspect={aspect} />
                    {aspect}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {ASPECTS.map((a) => (
                    <SelectItem key={a} value={a}>
                      <AspectGlyph aspect={a} />
                      {a}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {sizes.length > 1 && (
                <Select value={String(side)} onValueChange={(v) => v && props.onSide(Number(v))}>
                  <SelectTrigger size="sm" className={QUIET} aria-label={t("imageStudio.resolution")}>
                    <SelectValue>
                      <SizeIcon index={sizes.indexOf(side)} />
                      {side} px
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {sizes.map((s, i) => (
                      <SelectItem key={s} value={String(s)}>
                        <SizeIcon index={i} />
                        {s} px
                        <span className="text-muted-foreground">· {t(`imageStudio.sizeTier.${Math.min(i, 2)}`)}</span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </>
          )}

          <Select value={String(count)} onValueChange={(v) => v && props.onCount(Number(v))}>
            <SelectTrigger size="sm" className={QUIET} aria-label={t("imageStudio.count")}>
              <SelectValue>
                <Images />
                {count}×
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {Array.from({ length: MAX_BATCH }, (_, i) => i + 1).map((n) => (
                <SelectItem key={n} value={String(n)}>
                  <Images />
                  {t("imageStudio.countOption", { count: n })}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={props.styleId ?? "none"} onValueChange={(v) => props.onStyle(!v || v === "none" ? null : v)}>
            <SelectTrigger size="sm" className={QUIET} aria-label={t("imageStudio.style")}>
              <SelectValue>
                <Palette />
                {style ? t(`imageStudio.styles.${style.id}`) : t("imageStudio.style")}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">{t("imageStudio.styleNone")}</SelectItem>
              {IMAGE_STYLES.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {t(`imageStudio.styles.${s.id}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <span className="flex items-center">
            <Button
              size="sm"
              variant={props.improve.on ? "secondary" : "ghost"}
              className={cn("h-6 gap-1 rounded-r-none px-2 text-xs", props.improve.on && "text-primary")}
              disabled={!props.improve.writerName}
              onClick={() => props.improve.onChange(!props.improve.on)}
              aria-pressed={props.improve.on}
              title={
                props.improve.writerName
                  ? t(props.improve.on ? "imageStudio.improveOn" : "imageStudio.improveOff", { model: props.improve.writerName })
                  : t("imageStudio.improveNeedsModel")
              }
            >
              <Sparkles /> {t("imageStudio.improve")}
            </Button>
            <Popover
              open={writerOpen}
              onOpenChange={(open) => {
                if (!open && pickerOpen) return
                setWriterOpen(open)
              }}
            >
              <PopoverTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant={props.improve.on ? "secondary" : "ghost"}
                    className="size-6 rounded-l-none"
                    aria-label={t("imageStudio.improveSettings")}
                    title={t("imageStudio.improveSettings")}
                  />
                }
              >
                <Settings2 />
              </PopoverTrigger>
              <PopoverContent align="start" side="top" className="w-72 space-y-2 p-3">
                <p className="text-xs font-medium">{t("imageStudio.improveModel")}</p>
                <p className="text-[11px] leading-snug text-muted-foreground">{t("imageStudio.improveModelHint")}</p>
                <ModelField
                  label=""
                  value={props.improve.chosen}
                  onChange={props.improve.onChoose}
                  onOpenChange={setPickerOpen}
                  nullLabel={t("imageStudio.improveFollowChat")}
                />
                {props.improve.writerName && (
                  <p className="text-[11px] text-muted-foreground">{t("imageStudio.improveUsing", { model: props.improve.writerName })}</p>
                )}
              </PopoverContent>
            </Popover>
          </span>

          {props.advanced && !edit && (
            <Popover>
              <PopoverTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="size-6"
                    aria-label={t("imageStudio.advanced.title")}
                    title={t("imageStudio.advanced.title")}
                  />
                }
              >
                <SlidersHorizontal />
              </PopoverTrigger>
              <PopoverContent align="start" side="top" className="w-80 space-y-3 p-3">
                <p className="text-xs font-medium">{t("imageStudio.advanced.title")}</p>

                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-0.5">
                    <p className="text-xs">{t("imageStudio.advanced.variety")}</p>
                    <p className="text-[11px] leading-snug text-muted-foreground">{t("imageStudio.advanced.varietyHint")}</p>
                  </div>
                  <Switch checked={props.advanced.variety} onCheckedChange={props.advanced.onVariety} aria-label={t("imageStudio.advanced.variety")} />
                </div>

                <div className="space-y-1">
                  <p className="text-xs">{t("imageStudio.advanced.stepsTitle")}</p>
                  <SegmentedControl
                    size="sm"
                    className="w-full [&>*]:flex-1"
                    options={props.advanced.steps.options.map((n) => ({
                      value: String(n),
                      label: String(n),
                      hint: n === props.advanced?.steps.modelDefault ? t("imageStudio.advanced.stepsDefault") : undefined,
                    }))}
                    value={String(props.advanced.steps.value)}
                    onChange={(v) => props.advanced?.steps.onChange(Number(v))}
                  />
                  <p className="text-[11px] leading-snug text-muted-foreground">
                    {t("imageStudio.advanced.stepsHint", { count: props.advanced.steps.modelDefault })}
                  </p>
                </div>

                <div className="space-y-1">
                  <p className="text-xs">{t("imageStudio.advanced.promptStrength")}</p>
                  {props.advanced.promptStrength ? (
                    <SegmentedControl
                      size="sm"
                      className="w-full [&>*]:flex-1"
                      options={PROMPT_STRENGTHS.map((v) => ({ value: v, label: t(`imageStudio.advanced.prompt.${v}`) }))}
                      value={props.advanced.promptStrength}
                      onChange={props.advanced.onPromptStrength}
                    />
                  ) : (
                    <p className="text-[11px] leading-snug text-muted-foreground">{t("imageStudio.advanced.promptStrengthNone")}</p>
                  )}
                </div>

                {attachments && attachments.items.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-xs">{t("imageStudio.advanced.referenceStrength")}</p>
                    <SegmentedControl
                      size="sm"
                      className="w-full [&>*]:flex-1"
                      options={REFERENCE_STRENGTHS.map((v) => ({ value: v, label: t(`imageStudio.advanced.reference.${v}`) }))}
                      value={props.advanced.referenceStrength}
                      onChange={props.advanced.onReferenceStrength}
                    />
                  </div>
                )}
              </PopoverContent>
            </Popover>
          )}

          <span className="ml-auto flex items-center gap-1.5">
            <Button
              size="icon-sm"
              className="rounded-full"
              disabled={!props.canSubmit}
              onClick={props.onSubmit}
              aria-label={t("imageStudio.generate")}
              title={t("imageStudio.generate")}
            >
              {props.busy ? <Loader2 className="animate-spin" /> : <ArrowUp />}
            </Button>
          </span>
        </div>
      </div>
      {props.blocker ? (
        <p className="mx-auto mt-1.5 max-w-3xl px-2 text-[11px] text-amber-500">{props.blocker}</p>
      ) : props.improving ? (
        <p className="mx-auto mt-1.5 max-w-3xl px-2 text-[11px] text-muted-foreground">{t("imageStudio.improving")}</p>
      ) : (
        props.estimate && (
          <p className="mx-auto mt-1.5 max-w-3xl px-2 text-[11px] text-muted-foreground">
            {t("imageStudio.estimate", { seconds: props.estimate * count })}
          </p>
        )
      )}
    </div>
  )
}
