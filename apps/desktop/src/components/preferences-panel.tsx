import { useState } from "react"
import { useTranslation } from "react-i18next"
import {
  Bot,
  Brain,
  Network,
  ChevronDown,
  FileSearch,
  FolderIcon,
  MessageCircle,
  PenLine,
  LanguagesIcon,
  Lightbulb,
} from "lucide-react"
import { SettingRow, SettingSegment, SettingSelect, SettingSwitch, SettingsPage, SettingsSection } from "@/src/components/settings-row"
import { Button } from "@/components/ui/button"
import { ModelField } from "@/src/components/model-field"
import { ThinkingMenu } from "@/src/components/thinking-menu"
import { GeneralSettings } from "@/src/components/general-settings"
import { PermissionRulesPanel, PermissionRulesRow } from "@/src/components/permission-rules-section"
import { WorktreeSettings } from "@/src/components/worktree-settings"
import { useAppSettings } from "@/src/stores/app-settings"
import { PERSONA_NOTE_MAX, personaPromptLines, type PersonaStyle } from "@shared/persona"
import { useProviderStore } from "@/src/stores/provider-store"
import { useModelModePrefs } from "@/src/stores/model-mode-prefs"
import type { BrainContextMode, SkillHintsMode } from "@/src/stores/brain-prefs"
import { useBrainPrefs } from "@/src/stores/brain-prefs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { LOCALE_LABELS, SUPPORTED_LOCALES, useLocaleStore, type AppLocale } from "@/src/stores/locale-store"

type PrefsTab = "chat" | "code"

function useContextOptions(): { value: BrainContextMode; label: string; hint: string }[] {
  const { t } = useTranslation()
  return [
    { value: "off", label: t("preferences.context.off.label"), hint: t("preferences.context.off.hint") },
    { value: "all", label: t("preferences.context.all.label"), hint: t("preferences.context.all.hint") },
    { value: "memory", label: t("preferences.context.memory.label"), hint: t("preferences.context.memory.hint") },
  ]
}

function ContextSelect({ value, onChange, options }: {
  value: BrainContextMode
  onChange: (v: BrainContextMode) => void
  /** Another list of the same three values (the skill hints reuse this select) */
  options?: { value: BrainContextMode; label: string; hint: string }[]
}) {
  const fallback = useContextOptions()
  const list = options ?? fallback
  return (
    <Select value={value} onValueChange={(v) => v && onChange(v as BrainContextMode)}>
      <SelectTrigger className="min-w-48">
        <SelectValue>
          {(v) => list.find((o) => o.value === v)?.label ?? v}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {list.map((opt) => (
          <SelectItem key={opt.value} value={opt.value}>
            {opt.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function MemorySection({ isCode }: { isCode: boolean }) {
  const { t } = useTranslation()
  // The condition goes INSIDE the selector: calling one hook or another according to the
  // prop leaves the hook order depending on it. Today it works because each
  // call site passes a fixed `isCode`, but it is enough for someone to make the prop dynamic
  // to break it at runtime.
  const context = useBrainPrefs((s) => (isCode ? s.codeContext : s.chatContext))
  const setter = useBrainPrefs((s) => (isCode ? s.setCodeContext : s.setChatContext))

  const description = isCode
    ? t("preferences.context.descriptionCode")
    : t("preferences.context.descriptionChat")

  return (
    <SettingRow icon={Brain} title={t("preferences.context.title")} description={description}>
      <ContextSelect value={context} onChange={setter} />
    </SettingRow>
  )
}

function useSkillHintOptions(): { value: SkillHintsMode; label: string; hint: string }[] {
  const { t } = useTranslation()
  return [
    { value: "off", label: t("preferences.skillHints.off.label"), hint: t("preferences.skillHints.off.hint") },
    { value: "all", label: t("preferences.skillHints.all.label"), hint: t("preferences.skillHints.all.hint") },
    { value: "memory", label: t("preferences.skillHints.memory.label"), hint: t("preferences.skillHints.memory.hint") },
  ]
}

/**
 * One setting for both modes — a skill hint is not per conversation. It shows in the chat
 * and in the code preferences reading the SAME value, so nobody thinks it is per tab.
 */
function SkillHintsSection() {
  const { t } = useTranslation()
  const skillHints = useBrainPrefs((s) => s.skillHints)
  const setSkillHints = useBrainPrefs((s) => s.setSkillHints)
  const options = useSkillHintOptions()

  return (
    <SettingRow icon={Lightbulb} title={t("preferences.skillHints.title")} description={t("preferences.skillHints.description")}>
      <ContextSelect value={skillHints} onChange={setSkillHints} options={options} />
    </SettingRow>
  )
}

function ChatPrefs() {
  const { t } = useTranslation()

  return (
    <SettingsSection title={t("settings.sections.context")}>
      <MemorySection isCode={false} />
      <SkillHintsSection />
    </SettingsSection>
  )
}

function CodePrefs() {
  const { t } = useTranslation()
  const { autoCreateFolders, setAutoCreateFolders } = useModelModePrefs()
  // Subagents and orchestra: the same state as the "+" gears (provider-store),
  // synced with the phone — changing it here changes it there, and vice versa.
  const workerModel = useProviderStore((s) => s.workerModel)
  const setWorkerModel = useProviderStore((s) => s.setWorkerModel)
  const workerReasoning = useProviderStore((s) => s.workerReasoning)
  const setWorkerReasoning = useProviderStore((s) => s.setWorkerReasoning)
  const orchestratorModel = useProviderStore((s) => s.orchestratorModel)
  const setOrchestratorModel = useProviderStore((s) => s.setOrchestratorModel)
  const orchestratorReasoning = useProviderStore((s) => s.orchestratorReasoning)
  const setOrchestratorReasoning = useProviderStore((s) => s.setOrchestratorReasoning)

  return (
    <>
      <SettingsSection title={t("settings.sections.models")}>
        {/* Clearing records null: null is what makes the worker (or the conductor) follow the
            chat model — the same contract as the "+" dialog. Switching model
            turns the reasoning back to off: another model, other levels. */}
          <ModelField
            icon={Bot}
            description={t("preferences.subagentModelHint")}
            label={t("preferences.subagentModel")}
            value={workerModel}
            nullLabel={t("preferences.sameAsMainModel")}
            onChange={(m) => {
              setWorkerModel(m)
              setWorkerReasoning(null)
            }}
            action={<ThinkingMenu model={workerModel} value={workerReasoning} onChange={setWorkerReasoning} />}
          />
          <ModelField
            icon={Network}
            description={t("preferences.orchestraModelHint")}
            label={t("preferences.orchestraModel")}
            value={orchestratorModel}
            nullLabel={t("preferences.sameAsMainModel")}
            onChange={(m) => {
              setOrchestratorModel(m)
              setOrchestratorReasoning(null)
            }}
            action={<ThinkingMenu model={orchestratorModel} value={orchestratorReasoning} onChange={setOrchestratorReasoning} />}
          />
      </SettingsSection>
      <SettingsSection title={t("settings.sections.context")}>
        <MemorySection isCode={true} />
        <SkillHintsSection />
      </SettingsSection>
      <SettingsSection title={t("settings.sections.workspace")}>
        <SettingRow icon={FolderIcon} title={t("preferences.autoFolders.title")} description={t("preferences.autoFolders.description")}>
          <SettingSwitch checked={autoCreateFolders} onChange={setAutoCreateFolders} label={t("preferences.autoFolders.title")} />
        </SettingRow>
        <WorktreeSettings />
      </SettingsSection>
    </>
  )
}

function LanguageRow() {
  const { t } = useTranslation()
  const locale = useLocaleStore((s) => s.locale)
  const setLocale = useLocaleStore((s) => s.setLocale)

  return (
    <SettingRow icon={LanguagesIcon} title={t("preferences.language.title")} description={t("preferences.language.description")}>
      <SettingSelect<string>
        value={locale}
        onChange={(value) => setLocale(value as AppLocale)}
        options={SUPPORTED_LOCALES.map((value) => ({
          value,
          label: value === "system" ? t("preferences.language.system") : LOCALE_LABELS[value],
        }))}
      />
    </SettingRow>
  )
}

/** Order in which the styles appear on screen. */
const PERSONA_OPTIONS: PersonaStyle[] = ["default", "direct", "mentor", "technical"]

/**
 * How Orbit speaks. It counts in both modes, which is why it sits above the tabs.
 *
 * The adjustment is a COMPLEMENT, not an edit of the prompt: the text the model reads lives
 * in English in the shared package, and the user writes in their language a
 * sentence that is added to the style. The "see the exact text" shows the literal, read-
 * only — whoever wants to check can check, and nobody breaks the identity without
 * noticing.
 */
function BehaviorSection() {
  const { t } = useTranslation()
  const persona = useAppSettings((s) => s.settings.persona)
  const update = useAppSettings((s) => s.update)
  const [showPrompt, setShowPrompt] = useState(false)
  // Chat composition (style + adjustment); in code one more line of register
  // calibration enters that is not worth showing here.
  const exact = personaPromptLines(persona.style, persona.note, "chat").join("\n\n")

  return (
    <SettingsSection title={t("preferences.behavior.title")}>
      <SettingRow icon={MessageCircle} title={t("preferences.behavior.styleTitle")} description={t(`preferences.behavior.styles.${persona.style}.hint`)}>
        <SettingSelect<PersonaStyle>
          value={persona.style}
          onChange={(style) => update({ persona: { ...persona, style } })}
          options={PERSONA_OPTIONS.map((value) => ({ value, label: t(`preferences.behavior.styles.${value}.label`) }))}
        />
      </SettingRow>

      <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
        <div className="flex items-center gap-3">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
            <PenLine className="size-4 text-muted-foreground" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium">{t("preferences.behavior.noteTitle")}</p>
            <p className="text-[11px] leading-tight text-muted-foreground">{t("preferences.behavior.noteHint")}</p>
          </div>
          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">{PERSONA_NOTE_MAX - persona.note.length}</span>
        </div>
        <textarea
          value={persona.note}
          onChange={(e) => update({ persona: { ...persona, note: e.target.value } })}
          maxLength={PERSONA_NOTE_MAX}
          rows={2}
          placeholder={t("preferences.behavior.notePlaceholder")}
          className="w-full resize-none rounded-md border border-input bg-transparent px-2.5 py-2 text-xs leading-relaxed outline-none transition-colors placeholder:text-muted-foreground/60 focus-visible:border-ring"
        />
      </div>

      {/* Only when there is something to show: the default style with no adjustment sends no extra text. */}
      {exact && (
        <>
          <SettingRow icon={FileSearch} title={t("preferences.behavior.showPrompt")} description={t("preferences.behavior.promptHint")}>
            <Button variant="outline" size="sm" aria-expanded={showPrompt} onClick={() => setShowPrompt((v) => !v)}>
              <ChevronDown className={`size-3.5 transition-transform ${showPrompt ? "rotate-180" : ""}`} />
            </Button>
          </SettingRow>
          {showPrompt && (
            <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg border border-border bg-muted/30 p-3 font-mono text-[10px] leading-relaxed text-muted-foreground">
              {exact}
            </pre>
          )}
        </>
      )}
    </SettingsSection>
  )
}

export function PreferencesPanel() {
  const { t } = useTranslation()
  const [tab, setTab] = useState<PrefsTab>("chat")
  const [view, setView] = useState<"main" | "permissions">("main")

  // A sub-screen replaces the tab's content, the way the appearance panel
  // already does with the visible modes — the settings nav stays put.
  if (view === "permissions") {
    return <PermissionRulesPanel onBack={() => setView("main")} />
  }

  return (
    <SettingsPage>
      {/* Options that count for the whole app come before the tabs per conversation type. */}
      <SettingsSection title={t("settings.sections.general")}>
        <LanguageRow />
        <GeneralSettings />
        <PermissionRulesRow onOpen={() => setView("permissions")} />
      </SettingsSection>

      <BehaviorSection />

      <SettingsSection title={t("preferences.byMode")}>
        <SettingSegment<PrefsTab>
          options={[
            { value: "chat", label: t("preferences.tabChat") },
            { value: "code", label: t("preferences.tabCode") },
          ]}
          value={tab}
          onChange={setTab}
          className="flex w-full"
        />
      </SettingsSection>

      {tab === "chat" ? <ChatPrefs /> : <CodePrefs />}
    </SettingsPage>
  )
}
