import { useState } from "react"
import { useTranslation } from "react-i18next"
import { Bot, FlaskConical, Image, KeyRound, Monitor, MousePointer2, ShieldCheck } from "lucide-react"
import { COMPUTER_SCREENSHOT_EDGES, type ComputerPointer } from "@shared/app-settings"
import { computerStopShortcut, type ComputerTestResult } from "@shared/computer"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { ModelField } from "@/src/components/model-field"
import { SettingNotice, SettingRow, SettingSegment, SettingSelect, SettingSwitch, SettingsPage, SettingsSection } from "@/src/components/settings-row"
import { computerApi, windowApi } from "@/src/lib/ipc"
import { useAppSettings } from "@/src/stores/app-settings"
import { LinuxIssuesNotice, MacPermissionLines, PermissionBadge, useComputerStatus } from "@/src/components/computer-permissions"
import { Truncate } from "@/components/ui/truncated-text"

/** Preferences → Computer: the general switch, the pointer and the macOS permissions (on Windows, the state of the UI Automation host). */
export function ComputerPanel() {
  const { t } = useTranslation()
  const computer = useAppSettings((s) => s.settings.computer)
  const update = useAppSettings((s) => s.update)
  const [test, setTest] = useState<ComputerTestResult | "busy" | null>(null)
  const { status, refresh } = useComputerStatus()

  const runTest = async () => {
    setTest("busy")
    setTest(await computerApi.test())
    refresh()
  }

  const unavailable = status && !status.available
  const set = (patch: Partial<typeof computer>) => update({ computer: { ...computer, ...patch } })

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

        {windowApi.platform === "win32" || windowApi.platform === "linux" ? (
          <SettingsSection title={t(`computerSettings.${windowApi.platform}.title`)} description={t(`computerSettings.${windowApi.platform}.description`)}>
            <SettingRow
              icon={KeyRound}
              title={t("computerSettings.permissions.accessibility")}
              description={status?.accessibility ? t(`computerSettings.${windowApi.platform}.ready`) : t(`computerSettings.${windowApi.platform}.down`, { reason: windowApi.platform === "linux" ? "" : (status?.notes?.[0] ?? "") })}
            >
              <PermissionBadge granted={Boolean(status?.accessibility)} />
            </SettingRow>
            {windowApi.platform === "linux" ? <LinuxIssuesNotice status={status} refresh={refresh} /> : <SettingNotice>{t("computerSettings.windows.elevated")}</SettingNotice>}
          </SettingsSection>
        ) : (
          <SettingsSection title={t("computerSettings.permissions.title")} description={t("computerSettings.permissions.description")}>
            <MacPermissionLines status={status} refresh={refresh} />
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
