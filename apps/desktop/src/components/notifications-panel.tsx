import { useEffect } from "react"
import { useTranslation } from "react-i18next"
import { Bell, MessageSquareIcon, TriangleAlert } from "lucide-react"
import { SettingRow, SettingSwitch, SettingsPage, SettingsSection } from "@/src/components/settings-row"
import { useNotificationPrefsStore } from "@/src/stores/notification-prefs-store"

export function NotificationsPanel() {
  const { t } = useTranslation()
  const prefs = useNotificationPrefsStore((s) => s.prefs)
  const setPref = useNotificationPrefsStore((s) => s.setPref)
  const loadPrefs = useNotificationPrefsStore((s) => s.loadPrefs)

  useEffect(() => {
    void loadPrefs()
  }, [loadPrefs])

  const items = [
    { key: "pendingAsk", icon: Bell, title: t("preferences.notifications.pendingAskTitle"), description: t("preferences.notifications.pendingAskDescription") },
    { key: "newMessage", icon: MessageSquareIcon, title: t("preferences.notifications.newMessageTitle"), description: t("preferences.notifications.newMessageDescription") },
    { key: "chatError", icon: TriangleAlert, title: t("preferences.notifications.chatErrorTitle"), description: t("preferences.notifications.chatErrorDescription") },
  ] as const

  return (
    <SettingsPage>
      <SettingsSection title={t("settings.sections.alerts")}>
        {items.map(({ key, icon, title, description }) => (
          <SettingRow key={key} icon={icon} title={title} description={description}>
            <SettingSwitch checked={prefs[key]} onChange={(v) => void setPref(key, v)} label={title} />
          </SettingRow>
        ))}
      </SettingsSection>
    </SettingsPage>
  )
}
