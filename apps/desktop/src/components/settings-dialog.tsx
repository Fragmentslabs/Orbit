import { useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { AppWindow, Bell, BookOpen, Database, Globe, HardDrive, KeyRound, Monitor, Palette, Settings2, Shield, Volume2, Info } from "lucide-react"
import { isComputerPlatform } from "@shared/computer"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { PreferencesPanel } from "@/src/components/preferences-panel"
import { StoragePanel } from "@/src/components/storage-panel"
import { DataPanel } from "@/src/components/data-panel"
import { HowToPanel } from "@/src/components/how-to-panel"
import { AppearancePanel } from "@/src/components/appearance-panel"
import { SystemPanel } from "@/src/components/system-panel"
import { VoicePanel } from "@/src/components/settings-voice-panel"
import { NotificationsPanel } from "@/src/components/notifications-panel"
import { AboutPanel } from "@/src/components/about-panel"
import { BrowserPanel } from "@/src/components/browser-panel"
import { ComputerPanel } from "@/src/components/computer-panel"
import { OverlayPanel } from "@/src/components/overlay-panel"
import { windowApi } from "@/src/lib/ipc"
import { cn } from "@/lib/utils"
import { useSettingsUi, type SettingsTab } from "@/src/stores/settings-ui"
import { SETTINGS_TAB_LABEL_KEY } from "@/src/lib/settings-tabs"
import { ProvidersScreen } from "@/src/components/providers/providers-screen"

interface TabDef {
  id: SettingsTab
  label: string
  icon: typeof Shield
  description: string
  /** Feature still in testing: it gets the "Beta" badge in the list and in the title. */
  beta?: boolean
}

function useTabs(): TabDef[] {
  const { t } = useTranslation()
  // Order of the list: what people reach for most comes first (providers, preferences,
  // appearance, notifications), then the features they turn on, and the rarely visited
  // pages (data, system, help, about) come last.
  const tabs: TabDef[] = [
    { id: "providers", label: t(SETTINGS_TAB_LABEL_KEY.providers), icon: KeyRound, description: t("settings.tabs.providers.description") },
    { id: "autonomy", label: t(SETTINGS_TAB_LABEL_KEY.autonomy), icon: Shield, description: t("settings.tabs.autonomy.description") },
    { id: "appearance", label: t(SETTINGS_TAB_LABEL_KEY.appearance), icon: Palette, description: t("settings.tabs.appearance.description") },
    { id: "notifications", label: t(SETTINGS_TAB_LABEL_KEY.notifications), icon: Bell, description: t("settings.tabs.notifications.description") },
    { id: "browser", label: t(SETTINGS_TAB_LABEL_KEY.browser), icon: Globe, description: t("settings.tabs.browser.description") },
    // Computer: v1 only has a driver on macOS — on the other platforms the tab does not appear.
    { id: "computer", label: t(SETTINGS_TAB_LABEL_KEY.computer), icon: Monitor, description: t("settings.tabs.computer.description"), beta: true },
    { id: "voice", label: t(SETTINGS_TAB_LABEL_KEY.voice), icon: Volume2, description: t("settings.tabs.voice.description"), beta: true },
    // Overlay: the global shortcut panel (⇧⌘space). It sits next to voice because
    // "open in call mode" depends on it.
    { id: "overlay", label: t(SETTINGS_TAB_LABEL_KEY.overlay), icon: AppWindow, description: t("overlaySettings.description") },
    { id: "storage", label: t(SETTINGS_TAB_LABEL_KEY.storage), icon: HardDrive, description: t("settings.tabs.storage.description") },
    { id: "data", label: t(SETTINGS_TAB_LABEL_KEY.data), icon: Database, description: t("settings.tabs.data.description") },
    // System only has the Explorer's "Open with Orbit", which is exclusive to
    // Windows: on macOS/Linux the tab does not even appear (see the filter below).
    { id: "system", label: t(SETTINGS_TAB_LABEL_KEY.system), icon: Settings2, description: t("settings.tabs.system.description") },
    { id: "howto", label: t(SETTINGS_TAB_LABEL_KEY.howto), icon: BookOpen, description: t("settings.tabs.howto.description") },
    { id: "about", label: t(SETTINGS_TAB_LABEL_KEY.about), icon: Info, description: t("settings.tabs.about.description") },
  ]
  return tabs.filter(
    (tab) => (tab.id !== "system" || windowApi.platform === "win32") && (tab.id !== "computer" || isComputerPlatform(windowApi.platform)),
  )
}

/**
 * While the key field is open, this row owns the focus.
 *
 * The field lost the focus by itself in the middle of typing — and nobody else
 * recovered it: the `blur` went to the `body` with no user interaction and the
 * following keys fell into the void (it was not possible to register the key through the
 * model selector; the path through the sidebar sometimes escaped). Since there is no
 * way to know who steals the focus from outside, the field defends itself: if the focus goes to
 * the void without a recent `pointerdown`, it comes back — and records who took it, so
 * the next occurrence says the name of the culprit.
 */
interface SettingsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  initialTab?: SettingsTab
}

export function SettingsDialog({ open, onOpenChange, initialTab = "providers" }: SettingsDialogProps) {
  const { t } = useTranslation()
  const TABS = useTabs()
  const [tab, setTab] = useState<Exclude<SettingsTab, "mcp-skills">>(initialTab === "mcp-skills" ? "providers" : initialTab)
  const providerSearchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) setTab(initialTab === "mcp-skills" ? "providers" : initialTab)
  }, [initialTab, open])

  const active = TABS.find((tb) => tb.id === tab) ?? TABS[0]

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-sm sm:max-w-4xl p-0 gap-0 overflow-hidden"
        showCloseButton
        initialFocus={tab === "providers" ? providerSearchRef : undefined}
      >
        <div className="flex flex-row h-[600px]">
          <nav className="w-48 shrink-0 border-r bg-muted/30 p-2">
            <DialogHeader className="px-2 py-2 text-left">
              <DialogTitle className="text-sm">{t("settings.title")}</DialogTitle>
              <DialogDescription className="text-[11px] sr-only">
                {t("settings.description")}
              </DialogDescription>
            </DialogHeader>
            <ul className="mt-1 flex flex-col gap-0.5">
              {TABS.map(({ id, label, icon: Icon, beta }) => (
                <li key={id}>
                    <button
                      type="button"
                      onClick={() => { if (id !== "mcp-skills") setTab(id) }}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                        tab === id
                          ? "bg-muted text-foreground"
                          : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                      )}
                    >
       
                               <Icon className="size-3.5 shrink-0" />
                    {label}
                    {beta && (
                      <Badge variant="outline" className="ml-auto h-4 px-1 text-[9px] font-medium">
                        {t("settings.beta")}
                      </Badge>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </nav>

          <div className="flex-1 min-w-0 p-4">
            <div className="mb-3 flex items-center gap-3 border-b pb-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                <active.icon className="size-4.5 text-muted-foreground" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold leading-tight">{active.label}</h2>
                  {active.beta && (
                    <Badge variant="outline" className="h-4 px-1 text-[9px] font-medium">
                      {t("settings.beta")}
                    </Badge>
                  )}
                </div>
                <p className="text-[11px] leading-tight text-muted-foreground">{active.description}</p>
              </div>
            </div>
            <div className="h-[520px] min-w-0">
              {active.id === "providers" ? <ProvidersScreen searchInputRef={providerSearchRef} /> : active.id === "autonomy" ? <PreferencesPanel /> : active.id === "appearance" ? <AppearancePanel /> : active.id === "notifications" ? <NotificationsPanel /> : active.id === "voice" ? <VoicePanel /> : active.id === "storage" ? <StoragePanel /> : active.id === "system" ? <SystemPanel /> : active.id === "browser" ? <BrowserPanel /> : active.id === "computer" ? <ComputerPanel /> : active.id === "overlay" ? <OverlayPanel /> : active.id === "howto" ? <HowToPanel /> : active.id === "about" ? <AboutPanel /> : <DataPanel />}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

/**
 * SINGLE instance of SettingsDialog, mounted at the root of the app and controlled by
 * `useSettingsUi`. Every entry point (account menu, macOS native menu,
 * /settings command, "manage providers" of the model selector) calls
 * `openSettings(tab)` and lands exactly on this dialog — before, each selector
 * mounted its own SettingsDialog inside its tree, and the chat input one
 * inherited the PromptInput handlers.
 */
export function SettingsDialogHost() {
  const open = useSettingsUi((s) => s.open)
  const tab = useSettingsUi((s) => s.tab)
  const setOpen = useSettingsUi((s) => s.setOpen)
  return <SettingsDialog open={open} onOpenChange={setOpen} initialTab={tab} />
}
