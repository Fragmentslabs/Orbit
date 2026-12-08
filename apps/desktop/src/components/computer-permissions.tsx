import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { PersonStanding, ScanEye, type LucideIcon } from "lucide-react"
import type { ComputerStatus } from "@shared/computer"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { SettingNotice, SettingRow } from "@/src/components/settings-row"
import { computerApi } from "@/src/lib/ipc"

/** Both macOS permissions the Computer mode needs (on Windows the UI Automation host is the only check). */
export function computerPermissionsOk(status: ComputerStatus | null): boolean {
  return Boolean(status?.available && status.accessibility && (status.platform !== "darwin" || status.screen === "granted"))
}

/** Status of the capability; it re-reads when the window gets focus back (the permission changes in System Settings). */
export function useComputerStatus() {
  const [status, setStatus] = useState<ComputerStatus | null>(null)
  const refresh = useCallback(() => {
    void computerApi.status().then(setStatus)
  }, [])
  useEffect(() => {
    refresh()
    window.addEventListener("focus", refresh)
    return () => window.removeEventListener("focus", refresh)
  }, [refresh])
  return { status, refresh }
}

export function PermissionBadge({ granted }: { granted: boolean }) {
  const { t } = useTranslation()
  return (
    <Badge variant="outline" className={cn("text-[10px]", granted ? "border-emerald-500/40 text-emerald-600 dark:text-emerald-400" : "border-amber-500/40 text-amber-600 dark:text-amber-400")}>
      {granted ? t("computerSettings.permissions.granted") : t("computerSettings.permissions.missing")}
    </Badge>
  )
}

export function PermissionLine({
  icon,
  label,
  description,
  granted,
  onRequest,
  onOpen,
}: {
  icon: LucideIcon
  label: string
  description?: string
  granted: boolean
  onRequest?: () => void
  onOpen: () => void
}) {
  const { t } = useTranslation()
  return (
    <SettingRow icon={icon} title={label} description={description}>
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

/** The macOS permission lines (+ notices), shared by Preferences → Computer and the setup dialog. */
export function MacPermissionLines({
  status,
  refresh,
  withDescriptions,
}: {
  status: ComputerStatus | null
  refresh: () => void
  withDescriptions?: boolean
}) {
  const { t } = useTranslation()
  // Screen Recording was requested and did not come: macOS may not have put Orbit in the list.
  const [screenAsked, setScreenAsked] = useState(false)
  const screenOk = status?.screen === "granted"
  return (
    <>
      <PermissionLine
        icon={PersonStanding}
        label={t("computerSettings.permissions.accessibility")}
        description={withDescriptions ? t("computerSettings.setup.accessibilityWhy") : undefined}
        granted={Boolean(status?.accessibility)}
        onRequest={() => void computerApi.requestAccessibility().then(refresh)}
        onOpen={() => void computerApi.openPane("accessibility")}
      />
      <PermissionLine
        icon={ScanEye}
        label={t("computerSettings.permissions.screen")}
        description={withDescriptions ? t("computerSettings.setup.screenWhy") : undefined}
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
      {/* Opened by a terminal, the owner of the permissions is the terminal. */}
      {status?.responsible ? (
        <SettingNotice tone="warning">{t("computerSettings.permissions.responsible", { app: status.responsible })}</SettingNotice>
      ) : (
        status?.dev && <SettingNotice>{t("computerSettings.permissions.dev")}</SettingNotice>
      )}
    </>
  )
}
