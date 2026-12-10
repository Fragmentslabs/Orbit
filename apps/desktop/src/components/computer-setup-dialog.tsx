import { useEffect } from "react"
import { useTranslation } from "react-i18next"
import { KeyRound, Monitor } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { LinuxIssuesNotice, MacPermissionLines, PermissionLine, computerPermissionsOk, useComputerStatus } from "@/src/components/computer-permissions"
import { SettingNotice } from "@/src/components/settings-row"
import { useSettingsUi } from "@/src/stores/settings-ui"
import { completeComputerSetup, useComputerSetup } from "@/src/stores/computer-setup"
import { windowApi } from "@/src/lib/ipc"

/** First use of the Computer mode (or a permission revoked later): grants and consent in one place. */
export function ComputerSetupDialog() {
  const { t } = useTranslation()
  const open = useComputerSetup((s) => s.open)
  const setOpen = useComputerSetup((s) => s.setOpen)
  const openSettings = useSettingsUi((s) => s.openSettings)
  const { status, refresh } = useComputerStatus()
  const ready = computerPermissionsOk(status)
  const unavailable = status && !status.available

  useEffect(() => {
    if (open) refresh()
  }, [open, refresh])

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Monitor className="size-4" />
            {t("computerSettings.setup.title")}
          </DialogTitle>
          <DialogDescription>{t("computerSettings.setup.description")}</DialogDescription>
        </DialogHeader>

        {unavailable ? (
          <SettingNotice tone="warning">{t(`computerSettings.unavailable.${status.reason ?? "platform"}`)}</SettingNotice>
        ) : windowApi.platform === "win32" || windowApi.platform === "linux" ? (
          <>
            <PermissionLine
              icon={KeyRound}
              label={t("computerSettings.permissions.accessibility")}
              description={status?.accessibility ? t(`computerSettings.${windowApi.platform}.ready`) : t(`computerSettings.${windowApi.platform}.down`, { reason: windowApi.platform === "linux" ? "" : (status?.notes?.[0] ?? "") })}
              granted={Boolean(status?.accessibility)}
              onOpen={refresh}
            />
            {windowApi.platform === "linux" ? <LinuxIssuesNotice status={status} refresh={refresh} /> : <SettingNotice>{t("computerSettings.windows.elevated")}</SettingNotice>}
          </>
        ) : (
          <MacPermissionLines status={status} refresh={refresh} withDescriptions />
        )}

        <DialogFooter className="sm:justify-between">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setOpen(false)
              openSettings("computer")
            }}
          >
            {t("computerSettings.setup.moreSettings")}
          </Button>
          <Button size="sm" disabled={!ready} onClick={completeComputerSetup}>
            {t("computerSettings.setup.enable")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
