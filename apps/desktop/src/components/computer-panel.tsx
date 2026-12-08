import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { Bot, FlaskConical, Image, KeyRound, type LucideIcon, Monitor, MousePointer2, PersonStanding, ScanEye, ShieldCheck } from "lucide-react"
import { COMPUTER_SCREENSHOT_EDGES, type ComputerPointer } from "@shared/app-settings"
import { computerStopShortcut, type ComputerStatus, type ComputerTestResult } from "@shared/computer"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { ModelField } from "@/src/components/model-field"
import { SettingNotice, SettingRow, SettingSegment, SettingSelect, SettingSwitch, SettingsPage, SettingsSection } from "@/src/components/settings-row"
import { computerApi, windowApi } from "@/src/lib/ipc"
import { useAppSettings } from "@/src/stores/app-settings"
import { Truncate } from "@/components/ui/truncated-text"

/** Preferences → Computer: the general switch, the pointer and the macOS permissions (on Windows, the state of the UI Automation host). */
export function ComputerPanel() {
  const { t } = useTranslation()
  const computer = useAppSettings((s) => s.settings.computer)
  const update = useAppSettings((s) => s.update)
  const [status, setStatus] = useState<ComputerStatus | null>(null)
  const [test, setTest] = useState<ComputerTestResult | "busy" | null>(null)
  // Screen Recording was requested and did not come: macOS may not have put
  // Orbit in the list — without this notice, the person enables an "Orbit" that is not the
  // app (seen in the test with the installed build) or is left not knowing what to do.
  const [screenAsked, setScreenAsked] = useState(false)

  const refresh = useCallback(() => {
    void computerApi.status().then(setStatus)
  }, [])

  // The permission changes outside the app (System Settings): it re-reads when the focus comes back.
  useEffect(() => {
    refresh()
    window.addEventListener("focus", refresh)
    return () => window.removeEventListener("focus", refresh)
  }, [refresh])

  const runTest = async () => {
    setTest("busy")
    setTest(await computerApi.test())
    refresh()
  }

  const unavailable = status && !status.available
  const set = (patch: Partial<typeof computer>) => update({ computer: { ...computer, ...patch } })
  const screenOk = status?.screen === "granted"

  const testText = (result: ComputerTestResult) => {
    if (result.ok) {
      const [app, count] = result.message.split(": ")
      return count ? t("computerSettings.test.okApp", { app: `${app} — ${count}`, ms: result.ms }) : t("computerSettings.test.ok", { ms: result.ms })
    }
    if (result.message === "axDenied") return t("computerSettings.test.axDenied")
    return t("computerSettings.test.failed", { reason: result.message })
  }

  return (
    <SettingsPage>
      {unavailable && <SettingNotice tone="warning">{t(`computerSettings.unavailable.${status.reason ?? "platform"}`)}</SettingNotice>}

      <div className={cn("flex flex-col gap-5", unavailable && "pointer-events-none opacity-50")}>
        <SettingsSection title={t("settings.sections.control")}>
          <SettingRow icon={Monitor} title={t("computerSettings.master.title")} description={t("computerSettings.master.description")}>
            <SettingSwitch
              checked={computer.enabled && !unavailable}
              onChange={(enabled) => set({ enabled })}
              label={t("computerSettings.master.title")}
            />
          </SettingRow>

          <SettingRow icon={MousePointer2} title={t("computerSettings.pointer.title")} description={t("computerSettings.pointer.description")}>
            <SettingSegment<ComputerPointer>
              value={computer.pointer}
              onChange={(pointer) => set({ pointer })}
              options={[
                { value: "directed", label: t("computerSettings.pointer.directed") },
                { value: "global", label: t("computerSettings.pointer.global") },
              ]}
            />
          </SettingRow>

          <SettingRow icon={Image} title={t("computerSettings.edge.title")} description={t("computerSettings.edge.description")}>
            <SettingSelect<string>
              value={String(computer.maxScreenshotEdge)}
              onChange={(value) => set({ maxScreenshotEdge: Number(value) })}
              options={COMPUTER_SCREENSHOT_EDGES.map((edge) => ({ value: String(edge), label: `${edge} px` }))}
            />
          </SettingRow>

          <ModelField
            icon={Bot}
            stacked
            description={t("computerSettings.model.hint")}
            label={t("computerSettings.model.title")}
            value={computer.model}
            nullLabel={t("computerSettings.model.none")}
            onChange={(model) => set({ model })}
          />
        </SettingsSection>

        {windowApi.platform === "win32" ? (
          <SettingsSection title={t("computerSettings.windows.title")} description={t("computerSettings.windows.description")}>
            <SettingRow
              icon={KeyRound}
              title={t("computerSettings.permissions.accessibility")}
              description={status?.accessibility ? t("computerSettings.windows.ready") : t("computerSettings.windows.down", { reason: status?.notes?.[0] ?? "" })}
            >
              <PermissionBadge granted={Boolean(status?.accessibility)} />
            </SettingRow>
            <SettingNotice>{t("computerSettings.windows.elevated")}</SettingNotice>
          </SettingsSection>
        ) : (
          <SettingsSection title={t("computerSettings.permissions.title")} description={t("computerSettings.permissions.description")}>
            <PermissionLine
              icon={PersonStanding}
              label={t("computerSettings.permissions.accessibility")}
              granted={Boolean(status?.accessibility)}
              onRequest={() => void computerApi.requestAccessibility().then(refresh)}
              onOpen={() => void computerApi.openPane("accessibility")}
            />
            <PermissionLine
              icon={ScanEye}
              label={t("computerSettings.permissions.screen")}
              granted={screenOk}
              onRequest={() =>
                void computerApi.requestScreen().then((r) => {
                  setScreenAsked(!r.granted)
                  refresh()
                })
              }
              onOpen={() => void computerApi.openPane("screen")}
            />
            {screenAsked && !screenOk && <SettingNotice tone="warning">{t("computerSettings.permissions.screenManual")}</SettingNotice>}
            {/* Opened by a terminal, the owner of the permissions is the terminal — the
                user allows "Electron" and nothing changes (Phase 0). */}
            {status?.responsible ? (
              <SettingNotice tone="warning">{t("computerSettings.permissions.responsible", { app: status.responsible })}</SettingNotice>
            ) : (
              status?.dev && <SettingNotice>{t("computerSettings.permissions.dev")}</SettingNotice>
            )}
          </SettingsSection>
        )}

        <SettingsSection title={t("settings.sections.test")}>
          <SettingRow icon={FlaskConical} title={t("computerSettings.test.title")} description={t("computerSettings.test.description")}>
            {test && test !== "busy" && (
              <Truncate text={testText(test)}>
                <span className={cn("max-w-48 truncate text-[11px]", test.ok ? "text-emerald-600 dark:text-emerald-400" : "text-destructive")}>
                  {testText(test)}
                </span>
              </Truncate>
            )}
            <Button variant="outline" size="sm" disabled={test === "busy"} onClick={() => void runTest()}>
              {t("computerSettings.test.button")}
            </Button>
          </SettingRow>

          <SettingRow
            icon={ShieldCheck}
            title={t("computerSettings.safety.title")}
            description={t("computerSettings.safety.description", { shortcut: computerStopShortcut(windowApi.platform) })}
          />
        </SettingsSection>
      </div>
    </SettingsPage>
  )
}

function PermissionBadge({ granted }: { granted: boolean }) {
  const { t } = useTranslation()
  return (
    <Badge variant="outline" className={cn("text-[10px]", granted ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400" : "border-amber-500/40 text-amber-600 dark:text-amber-400")}>
      {granted ? t("computerSettings.permissions.granted") : t("computerSettings.permissions.missing")}
    </Badge>
  )
}

function PermissionLine({ icon, label, granted, onRequest, onOpen }: { icon: LucideIcon; label: string; granted: boolean; onRequest?: () => void; onOpen: () => void }) {
  const { t } = useTranslation()
  return (
    <SettingRow icon={icon} title={label}>
      <PermissionBadge granted={granted} />
      {!granted && onRequest && (
        <Button variant="outline" size="sm" onClick={onRequest}>
          {t("computerSettings.permissions.request")}
        </Button>
      )}
      <Button variant="ghost" size="sm" onClick={onOpen}>
        {t("computerSettings.permissions.open")}
      </Button>
    </SettingRow>
  )
}
