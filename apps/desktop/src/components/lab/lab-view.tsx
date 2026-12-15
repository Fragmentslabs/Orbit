import { useEffect } from "react"
import { useTranslation } from "react-i18next"
import { AudioLines, Image as ImageIcon, Music, Video, type LucideIcon } from "lucide-react"
import { LAB_UPCOMING_SECTIONS, type LabSectionId } from "@shared/lab"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useLabStore } from "@/src/stores/lab-store"
import { ImagesView } from "@/src/components/images/images-view"
import { VoiceView } from "@/src/components/voice/voice-view"
import { SoundView } from "@/src/components/sound/sound-view"

const SECTION_ICONS: Record<LabSectionId | (typeof LAB_UPCOMING_SECTIONS)[number], LucideIcon> = {
  image: ImageIcon,
  voice: AudioLines,
  sounds: Music,
  video: Video,
}

/**
 * The Lab: the page that groups the local-generation sections; each is optional (activated on
 * first use). The title and the section switcher live in the app's standard header
 * (see `LabHeaderActions`); the tab itself cannot be hidden.
 */
export function LabView() {
  const section = useLabStore((s) => s.section)
  const settings = useLabStore((s) => s.settings)
  const loaded = useLabStore((s) => s.loaded)
  const { load, subscribe } = useLabStore.getState()

  useEffect(() => {
    void load()
    return subscribe()
  }, [load, subscribe])

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {section === "image" ? (
          <ImagesView />
        ) : section === "voice" ? (
          loaded && !settings.activated.voice ? (
            <ActivationCard section="voice" />
          ) : (
            <VoiceView />
          )
        ) : loaded && !settings.activated.sounds ? (
          <ActivationCard section="sounds" />
        ) : (
          <SoundView />
        )}
      </div>
    </div>
  )
}

/**
 * The section switcher, in the standard header's `extra` slot: compact nav buttons (not tabs), each
 * with its icon at the left. The upcoming sections come last and are the first to go when the
 * header gets narrow.
 */
export function LabHeaderActions() {
  const { t } = useTranslation()
  const section = useLabStore((s) => s.section)
  const setSection = useLabStore((s) => s.setSection)
  const base = "flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs"
  return (
    <nav className="flex min-w-0 items-center gap-0.5" aria-label={t("lab.switcher")}>
      {(["image", "voice", "sounds"] as const).map((id) => {
        const Icon = SECTION_ICONS[id]
        const active = section === id
        return (
          <button
            key={id}
            type="button"
            aria-current={active ? "page" : undefined}
            onClick={() => setSection(id)}
            className={cn(base, "cursor-pointer transition-colors hover:bg-accent hover:text-accent-foreground", active && "bg-accent font-medium text-accent-foreground")}
          >
            <Icon className="size-3.5 shrink-0" />
            {t(`lab.sections.${id}`)}
          </button>
        )
      })}
      <div className="hidden items-center gap-0.5 @3xl:flex">
        {LAB_UPCOMING_SECTIONS.map((id) => {
          const Icon = SECTION_ICONS[id]
          return (
            <button key={id} type="button" disabled title={t("lab.soon")} className={cn(base, "opacity-50")}>
              <Icon className="size-3.5 shrink-0" />
              {t(`lab.sections.${id}`)}
              <span className="text-[9px] text-muted-foreground">{t("lab.soon")}</span>
            </button>
          )
        })}
      </div>
    </nav>
  )
}

/** What a section that is not on shows: what it does, what turning it on changes, and the button. */
function ActivationCard({ section }: { section: "voice" | "sounds" }) {
  const { t } = useTranslation()
  const activate = useLabStore((s) => s.activate)
  const chat = t(`lab.activate.${section}.chat`, { defaultValue: "" }) as string
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <div className="flex max-w-md flex-col items-center gap-3 text-center">
        <h2 className="text-base font-semibold">{t(`lab.activate.${section}.title`)}</h2>
        <p className="text-sm text-muted-foreground">{t(`lab.activate.${section}.body`)}</p>
        {chat && <p className="text-xs text-muted-foreground">{chat}</p>}
        <Button onClick={() => void activate(section)}>{t(`lab.activate.${section}.button`)}</Button>
      </div>
    </div>
  )
}
