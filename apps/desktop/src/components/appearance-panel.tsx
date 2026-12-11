import { useState } from "react"
import {
  AlignLeft,
  Bot,
  BrainCircuit,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileText,
  Globe,
  LayoutPanelTop,
  Moon,
  Palette,
  PanelTop,
  Monitor,
  Network,
  RefreshCw,
  Search,
  Smile,
  Sun,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { PERSONA_VISIBILITY, type PersonaVisibility } from "@shared/appearance"
import { isComputerPlatform } from "@shared/computer"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { useTheme } from "@/components/theme-provider"
import { windowApi } from "@/src/lib/ipc"
import { ModeToggle } from "@/src/components/mode-toggle"
import { useAppearanceStore, type ModeId, type ModeLabelStyle, type TabClosePosition } from "@/src/stores/appearance-store"
import { SettingRow, SettingSegment, SettingSwitch, SettingsPage, SettingsSection } from "@/src/components/settings-row"

type ThemePref = "light" | "dark" | "system"
type View = "main" | "composer"

/** Grouping of the modes by usage context in the inputs. */
const MODE_GROUPS: { key: "both" | "chat" | "code"; ids: (ModeId | "web")[] }[] = [
  { key: "both", ids: ["plan", "simple", "brain", "vision", "computer"] },
  // In the chat, search and browser are ONE button ("Web"); the code input keeps only search.
  { key: "chat", ids: ["web"] },
  { key: "code", ids: ["search", "subagents", "orchestra", "loop"] },
]

function useClosePositionChips(): { value: TabClosePosition; label: string }[] {
  const { t } = useTranslation()
  return [
    { value: "left", label: t("appearance.tabClosePosition.left") },
    { value: "right", label: t("appearance.tabClosePosition.right") },
  ]
}

function useThemeChips(): { value: ThemePref; label: string; icon: typeof Sun }[] {
  const { t } = useTranslation()
  return [
    { value: "light", label: t("appearance.theme.light"), icon: Sun },
    { value: "dark", label: t("appearance.theme.dark"), icon: Moon },
    { value: "system", label: t("appearance.theme.system"), icon: Monitor },
  ]
}

function useModeRowOptions(): { id: ModeId; label: string; icon: typeof Search }[] {
  const { t } = useTranslation()
  return [
    { id: "search", label: t("input.modes.search.label"), icon: Search },
    { id: "browser", label: t("input.modes.browser.label"), icon: Globe },
    { id: "plan", label: t("codeInput.modes.plan.label"), icon: FileText },
    { id: "simple", label: t("input.modes.simple.label"), icon: AlignLeft },
    { id: "brain", label: t("input.modes.brain.label"), icon: BrainCircuit },
    { id: "vision", label: t("input.modes.vision.label"), icon: Eye },
    { id: "subagents", label: t("codeInput.modes.subagents.label"), icon: Bot },
    { id: "orchestra", label: t("codeInput.modes.orchestra.label"), icon: Network },
    { id: "loop", label: t("codeInput.modes.loop.label"), icon: RefreshCw },
    // Computer exists on macOS and Windows: on the other platforms the option disappears.
    ...(isComputerPlatform(windowApi.platform) ? [{ id: "computer" as const, label: t("input.modes.computer.label"), icon: Monitor }] : []),
  ]
}

function useLabelStyleChips(): { value: ModeLabelStyle; label: string }[] {
  const { t } = useTranslation()
  return [
    { value: "label", label: t("appearance.modeLabelStyle.label") },
    { value: "icon", label: t("appearance.modeLabelStyle.icon") },
  ]
}

/**
 * Sample of the bar under the input, drawn with the real `ModeToggle`: it shows the
 * visible modes in the saved order and the chosen label style. The toggles work
 * only here, so the person can see how "on" and "off" look.
 */
function ModesPreview({
  options,
  visible,
  iconOnly,
}: {
  options: { id: ModeId; label: string; icon: typeof Search }[]
  visible: ModeId[]
  iconOnly: boolean
}) {
  const { t } = useTranslation()
  const [on, setOn] = useState<ModeId[]>([])
  // The chat shows search and browser as one "Web" button.
  const webOn = visible.includes("search") || visible.includes("browser")
  const shown = options
    .filter((o) => (o.id === "browser" ? false : o.id === "search" ? webOn : visible.includes(o.id)))
    .map((o) => (o.id === "search" ? { ...o, label: t("input.modes.web.label"), icon: Search } : o))
  return (
    <div className="@container rounded-lg border border-border p-3">
      <p className="mb-2 text-[11px] text-muted-foreground">{t("appearance.bottomModes.preview")}</p>
      <div className="rounded-lg border border-input bg-background px-3 py-2">
        <p className="text-xs text-muted-foreground/60">{t("appearance.bottomModes.previewPlaceholder")}</p>
        <div className="mt-2 flex flex-wrap items-center gap-1">
          {shown.map((o) => (
            <ModeToggle
              key={o.id}
              icon={o.icon}
              label={o.label}
              description={o.label}
              active={on.includes(o.id)}
              onToggle={() => setOn((cur) => (cur.includes(o.id) ? cur.filter((x) => x !== o.id) : [...cur, o.id]))}
              iconOnly={iconOnly}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

function ModeRow({
  id,
  label,
  icon,
  checked,
  onToggle,
}: {
  id: ModeId
  label: string
  icon: typeof Search
  checked: boolean
  onToggle: (id: ModeId) => void
}) {
  return (
    <SettingRow icon={icon} title={label}>
      <SettingSwitch checked={checked} onChange={() => onToggle(id)} label={label} />
    </SettingRow>
  )
}

export function AppearancePanel() {
  const { t } = useTranslation()
  const { theme, setTheme } = useTheme()
  const modesInRow = useAppearanceStore((s) => s.modesInRow)
  const setModesInRow = useAppearanceStore((s) => s.setModesInRow)
  const modeLabelStyle = useAppearanceStore((s) => s.modeLabelStyle)
  const setModeLabelStyle = useAppearanceStore((s) => s.setModeLabelStyle)
  const personaVisibility = useAppearanceStore((s) => s.personaVisibility)
  const setPersonaVisibility = useAppearanceStore((s) => s.setPersonaVisibility)
  const tabClosePosition = useAppearanceStore((s) => s.tabClosePosition)
  const setTabClosePosition = useAppearanceStore((s) => s.setTabClosePosition)
  const [view, setView] = useState<View>("main")

  const themeChips = useThemeChips()
  const modeRowOptions = useModeRowOptions()
  const labelStyleChips = useLabelStyleChips()
  const closePositionChips = useClosePositionChips()

  const toggleMode = (id: ModeId) =>
    setModesInRow(modesInRow.includes(id) ? modesInRow.filter((m) => m !== id) : [...modesInRow, id])
  // "Web" is search + browser together: either stored flag counts as on, and switching sets both.
  const webOn = modesInRow.includes("search") || modesInRow.includes("browser")
  const toggleWeb = () => {
    const rest = modesInRow.filter((m) => m !== "search" && m !== "browser")
    setModesInRow(webOn ? rest : [...rest, "search", "browser"])
  }

  if (view === "composer") {
    return (
      <SettingsPage>
        <button
          type="button"
          onClick={() => setView("main")}
          className="flex w-fit items-center gap-1.5 rounded-lg px-1 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/50 hover:text-foreground"
        >
          <ChevronLeft className="size-4" />
          {t("appearance.back")}
        </button>

        <SettingsSection title={t("appearance.bottomModes.title")}>
          <ModesPreview options={modeRowOptions} visible={modesInRow} iconOnly={modeLabelStyle === "icon"} />
          <SettingRow icon={PanelTop} title={t("appearance.modeLabelStyle.title")}>
            <SettingSegment<ModeLabelStyle> value={modeLabelStyle} onChange={setModeLabelStyle} options={labelStyleChips} />
          </SettingRow>
        </SettingsSection>

        {MODE_GROUPS.map((group, index) => (
          <SettingsSection
            key={group.key}
            title={t(`appearance.bottomModes.modeGroups.${group.key}`)}
            description={index === 0 ? t("appearance.bottomModes.hint") : undefined}
          >
            {group.ids.map((id) => {
              if (id === "web") {
                return <SettingRow key="web" icon={Search} title={t("input.modes.web.label")}><SettingSwitch checked={webOn} onChange={toggleWeb} label={t("input.modes.web.label")} /></SettingRow>
              }
              const option = modeRowOptions.find((o) => o.id === id)
              if (!option) return null
              return (
                <ModeRow
                  key={id}
                  id={id}
                  label={option.label}
                  icon={option.icon}
                  checked={modesInRow.includes(id)}
                  onToggle={toggleMode}
                />
              )
            })}
          </SettingsSection>
        ))}
      </SettingsPage>
    )
  }

  return (
    <SettingsPage>
      <SettingsSection title={t("appearance.theme.title")}>
        <SettingRow icon={Palette} title={t("appearance.theme.title")}>
          <SettingSegment<ThemePref>
            value={theme as ThemePref}
            onChange={setTheme}
            options={themeChips.map(({ value, label }) => ({ value, label }))}
          />
        </SettingRow>
      </SettingsSection>

      <SettingsSection title={t("settings.sections.composer")}>
        <button type="button" onClick={() => setView("composer")} className="text-left">
          <SettingRow icon={LayoutPanelTop} title={t("appearance.bottomModes.title")} description={t("appearance.bottomModes.hint")}>
            <ChevronRight className="size-4 text-muted-foreground" />
          </SettingRow>
        </button>
      </SettingsSection>

      <SettingsSection title={t("appearance.tabClosePosition.title")}>
        <SettingRow icon={PanelTop} title={t("appearance.tabClosePosition.title")}>
          <SettingSegment<TabClosePosition> value={tabClosePosition} onChange={setTabClosePosition} options={closePositionChips} />
        </SettingRow>
      </SettingsSection>

      <SettingsSection title={t("appearance.persona.title")}>
        {/* Three states, and not a switch: the greeting persona and the one that
            floats over the conversation cost different things, and whoever turns it off
            usually wants only the second one out of the way. */}
        <SettingRow
          icon={Smile}
          title={t("appearance.persona.where")}
          description={t(`appearance.persona.options.${personaVisibility}.hint`)}
        >
          <Select
            value={personaVisibility}
            onValueChange={(value) => value && setPersonaVisibility(value as PersonaVisibility)}
          >
            <SelectTrigger size="sm" className="shrink-0">
              <SelectValue>{t(`appearance.persona.options.${personaVisibility}.label`)}</SelectValue>
            </SelectTrigger>
            {/* The open list does NOT inherit the trigger's width: by default it is
                as narrow as the trigger, and the option labels are sentences —
                they arrived cut off. Here it grows until the text fits and, if
                space is still missing, it wraps the line. */}
            <SelectContent
              align="end"
              alignItemWithTrigger={false}
              className="w-max min-w-(--anchor-width) max-w-[min(20rem,90vw)]"
            >
              {PERSONA_VISIBILITY.map((option) => (
                <SelectItem
                  key={option}
                  value={option}
                  className="items-start [&_[data-slot=select-item-text]]:whitespace-normal"
                >
                  {t(`appearance.persona.options.${option}.label`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
      </SettingsSection>
    </SettingsPage>
  )
}
