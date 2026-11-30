import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Globe, Heart, Star } from "lucide-react"
import { SettingRow, SettingsPage } from "@/src/components/settings-row"
import { windowApi } from "@/src/lib/ipc"
import { KO_FI_URL, ORBIT_GITHUB_URL, ORBIT_SITE_URL, WEBSITE_URL } from "@/src/lib/appLinks"
import orbitLogo from "@/src/assets/logo.png"

const open = (url: string) => window.open(url, "_blank")

export function AboutPanel() {
  const { t } = useTranslation()
  // The version lives in the main process (app.getVersion) — it is the same as the artifacts from
  // electron-builder and the one the mobile app shows on its About screen.
  const [version, setVersion] = useState("")
  useEffect(() => {
    void windowApi.version().then(setVersion)
  }, [])

  return (
    <SettingsPage>
      <div className="flex items-center gap-3">
        <img src={orbitLogo} alt="" className="size-12 shrink-0 rounded-xl" />
        <div className="min-w-0">
          <p className="text-base font-semibold leading-tight">Orbit</p>
          <p className="text-xs text-muted-foreground">
            {t("settings.about.developedBy")}{" "}
            <button type="button" onClick={() => open(WEBSITE_URL)} className="underline decoration-border underline-offset-2 hover:text-foreground">
              Fragments Labs
            </button>
          </p>
        </div>
        {version && (
          <span className="ml-auto shrink-0 rounded-full border px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
            {t("settings.about.version", { version })}
          </span>
        )}
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">{t("settings.about.intro")}</p>

      <div className="flex flex-col gap-2">
        <SettingRow icon={Globe} title={t("settings.about.site")} description="orbit.fragmentslabs.com">
          <Button variant="outline" size="sm" onClick={() => open(ORBIT_SITE_URL)}>
            {t("settings.about.open")}
          </Button>
        </SettingRow>
        <SettingRow icon={Star} title={t("settings.about.github")} description={t("settings.about.githubHint")}>
          <Button variant="outline" size="sm" onClick={() => open(ORBIT_GITHUB_URL)}>
            {t("settings.about.open")}
          </Button>
        </SettingRow>
      </div>

      <SettingRow icon={Heart} title={t("settings.about.support")}>
        <Button size="sm" onClick={() => open(KO_FI_URL)}>
          {t("settings.about.supportButton")}
        </Button>
      </SettingRow>
    </SettingsPage>
  )
}
