import { useState } from "react"
import { useTranslation } from "react-i18next"
import { Download, KeyRound, Loader2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/alert-dialog"
import { SettingNotice, SettingRow, SettingSwitch, SettingsPage, SettingsSection } from "@/src/components/settings-row"
import { dataApi } from "@/src/lib/ipc"

const LOCALSTORAGE_PREFIXES = ["orbit-", "theme", "sidebar", "panel-", "settings-", "preference"]

function collectLocalStorage(): Record<string, string> {
  const result: Record<string, string> = {}
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i)
    if (!key) continue
    if (LOCALSTORAGE_PREFIXES.some((p) => key.startsWith(p))) {
      const val = localStorage.getItem(key)
      if (val !== null) result[key] = val
    }
  }
  return result
}

export function DataPanel() {
  const { t } = useTranslation()
  const [includeAuth, setIncludeAuth] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [importing, setImporting] = useState(false)
  const [confirmingImport, setConfirmingImport] = useState(false)
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null)

  const handleExport = async () => {
    setExporting(true)
    setMessage(null)
    try {
      const ls = collectLocalStorage()
      const result = await dataApi.export(includeAuth, ls)
      if (result.cancelled) return
      setMessage({ type: "success", text: t("data.export.success", { path: result.filePath }) })
    } catch (e) {
      setMessage({ type: "error", text: t("data.export.error", { message: (e as Error).message }) })
    } finally {
      setExporting(false)
    }
  }

  const handleImport = async () => {
    setImporting(true)
    setMessage(null)
    try {
      const result = await dataApi.import()
      if (result.cancelled) return
      if (result.error) {
        setMessage({ type: "error", text: result.error })
        return
      }
      if (result.localStorage && Object.keys(result.localStorage).length > 0) {
        for (const [k, v] of Object.entries(result.localStorage)) {
          localStorage.setItem(k, v)
        }
      }
      setMessage({ type: "success", text: t("data.import.success") })
      setTimeout(() => window.location.reload(), 1500)
    } catch (e) {
      setMessage({ type: "error", text: t("data.import.error", { message: (e as Error).message }) })
    } finally {
      setImporting(false)
    }
  }

  return (
    <SettingsPage>
      <SettingsSection title={t("data.export.title")}>
        <SettingRow icon={Download} title={t("data.export.button")} description={t("data.export.description")}>
          <Button size="sm" disabled={exporting} onClick={() => void handleExport()}>
            {exporting && <Loader2 className="size-3.5 animate-spin" />}
            {t("data.export.button")}
          </Button>
        </SettingRow>
        <SettingRow icon={KeyRound} title={t("data.apiKeys.title")} description={t("data.apiKeys.description")}>
          <SettingSwitch checked={includeAuth} onChange={setIncludeAuth} label={t("data.apiKeys.title")} />
        </SettingRow>
      </SettingsSection>

      <SettingsSection title={t("data.import.title")}>
        <SettingRow icon={Upload} title={t("data.import.button")} description={t("data.import.description")}>
          <Button variant="outline" size="sm" disabled={importing} onClick={() => setConfirmingImport(true)}>
            {importing && <Loader2 className="size-3.5 animate-spin" />}
            {t("data.import.button")}
          </Button>
        </SettingRow>
      </SettingsSection>

      <ConfirmDialog
        open={confirmingImport}
        onOpenChange={setConfirmingImport}
        title={t("data.import.confirmTitle")}
        description={t("data.import.confirm")}
        confirmLabel={t("data.import.button")}
        cancelLabel={t("common.cancel")}
        destructive
        onConfirm={() => void handleImport()}
      />

      {message && <SettingNotice tone={message.type === "success" ? "success" : "error"}>{message.text}</SettingNotice>}
    </SettingsPage>
  )
}
