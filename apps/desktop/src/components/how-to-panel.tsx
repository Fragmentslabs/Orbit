import { useTranslation } from "react-i18next"
import { AlignLeft, Bot, Brain, BrainCircuit, Eye, FileText, Globe, KeyRound, Network, RefreshCw, Search, Shield, Sparkles } from "lucide-react"
import { SettingNotice, SettingRow, SettingsPage, SettingsSection } from "@/src/components/settings-row"

interface ModeInfo {
  id: string
  label: string
  modes: string[]
  description: string
  detail: string
  combo?: string[]
}

interface ComboInfo {
  label: string
  items: string[]
  description: string
}

const MODE_ICONS: Record<string, typeof Shield> = {
  search: Search,
  browser: Globe,
  thinking: Brain,
  simple: AlignLeft,
  brain: BrainCircuit,
  subagents: Bot,
  orchestra: Network,
  loop: RefreshCw,
  plan: FileText,
  permissions: KeyRound,
  vision: Eye,
}

export function HowToPanel() {
  const { t } = useTranslation()
  const modes = t("howto.modes", { returnObjects: true }) as ModeInfo[]
  const combos = t("howto.combos", { returnObjects: true }) as ComboInfo[]

  return (
    <SettingsPage>
      <SettingsSection title={t("howto.title")}>
        {modes.map((mode) => {
          const Icon = MODE_ICONS[mode.id] ?? Shield
          return (
            <SettingRow key={mode.id} icon={Icon} title={mode.label} description={mode.description}>
              {mode.modes.map((m) => (
                <span key={m} className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                  {m}
                </span>
              ))}
            </SettingRow>
          )
        })}
      </SettingsSection>

      <SettingsSection title={t("howto.recommended.title")} description={t("howto.recommended.description")}>
        {combos.map((combo) => (
          <SettingRow key={combo.label} icon={Sparkles} title={combo.items.join(" + ")} description={combo.description} />
        ))}
      </SettingsSection>

      <SettingNotice>
        <p className="font-medium text-foreground">{t("howto.tip.title")}</p>
        <p className="mt-0.5">{t("howto.tip.text")}</p>
      </SettingNotice>
    </SettingsPage>
  )
}
