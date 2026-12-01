import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { FolderOpen, Loader2 } from "lucide-react"
import { SettingNotice, SettingRow, SettingSwitch, SettingsPage, SettingsSection } from "@/src/components/settings-row"
import { openWithApi } from "@/src/lib/ipc"

interface OpenWithStatus {
  supported: boolean
  registered: boolean
  error?: string
}

/**
 * Integrations with the operating system. Today only the Explorer's "Open with
 * Orbit" (Windows) — registered in HKCU, with no need for admin.
 */
export function SystemPanel() {
  const { t } = useTranslation()
  const [status, setStatus] = useState<OpenWithStatus | null>(null)
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(() => {
    void openWithApi.status().then(setStatus)
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  const toggle = async () => {
    if (!status?.supported || busy) return
    setBusy(true)
    try {
      if (status.registered) {
        await openWithApi.unregister()
      } else {
        await openWithApi.register()
      }
    } finally {
      setBusy(false)
      refresh()
    }
  }

  const enabled = status?.registered ?? false

  return (
    <SettingsPage>
      <SettingsSection title={t("system.openWith.title")}>
        <SettingRow icon={FolderOpen} title={t("system.openWith.enabled")} description={t("system.openWith.description")}>
          {busy ? (
            <Loader2 className="size-4 animate-spin text-muted-foreground" />
          ) : (
            <span className={status?.supported ? undefined : "pointer-events-none opacity-50"}>
              <SettingSwitch checked={enabled} onChange={() => void toggle()} label={t("system.openWith.enabled")} />
            </span>
          )}
        </SettingRow>
        {status && !status.supported && <SettingNotice>{t("system.openWith.devHint")}</SettingNotice>}
      </SettingsSection>
    </SettingsPage>
  )
}
