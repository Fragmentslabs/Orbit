import { useEffect } from "react"
import { useTranslation } from "react-i18next"
import { FolderSearch } from "lucide-react"

import { Button } from "@/components/ui/button"
import { subscribeInitEvents, useInitStore } from "@/src/stores/init-store"
import { captureSessionConfig } from "@/src/stores/inherit-session-config"
import { useSessionStore } from "@/src/stores/session-store"

/**
 * Welcome card of code mode: it appears when the open folder is a
 * new project (no previous chat references it as the main directory and
 * there are no init memories). Clickable — it creates a new session that sends /init.
 * From then on the progress is followed in the conversation, not in the card.
 */

export function InitProjectCard({ directory, sessionId }: {
  directory: string
  sessionId?: string
}) {
  const sessions = useSessionStore((s) => s.sessions)
  const initialized = useInitStore((s) => s.initialized[directory])
  const dismissed = useInitStore((s) => s.dismissed.includes(directory))
  const check = useInitStore((s) => s.check)
  const dismiss = useInitStore((s) => s.dismiss)

  const createSession = useSessionStore((s) => s.createSession)
  const sendMessage = useSessionStore((s) => s.sendMessage)
  const selectSession = useSessionStore((s) => s.selectSession)

  useEffect(() => {
    subscribeInitEvents()
    void check(directory)
  }, [directory, check])

  const hasPreviousChat = sessions.some(
    (s) => s.id !== sessionId && s.directory === directory,
  )

  if (dismissed || hasPreviousChat || initialized !== false) return null

  const handleAnalyze = async () => {
    dismiss(directory)
    // The analysis chat keeps the model (and thinking/permission) of the chat that shows the card. It is read
    // BEFORE the session exists: the new session becomes the most recent chat, and a draft borrows its model
    // from the most recent chat — reading afterwards gave the global default, not the model on screen.
    const inherit = captureSessionConfig(sessionId)
    const session = await createSession("code", { directory })
    inherit(session.id)
    await sendMessage("code", "/init", { options: { initMode: true }, sessionId: session.id, directory })
    selectSession("code", session.id)
  }

  return <InitProjectCardView onAnalyze={handleAnalyze} onLater={() => dismiss(directory)} />
}

/** The card itself, for the machine it runs on to feed (this one's chat or another desktop's). */
export function InitProjectCardView({ onAnalyze, onLater }: { onAnalyze: () => void; onLater: () => void }) {
  const { t } = useTranslation()
  return (
    <div className="rounded-xl border bg-card p-3 text-sm shadow-sm">
      <div className="flex items-start gap-3">
        <FolderSearch className="mt-0.5 size-5 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{t("initProject.title")}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t("initProject.description")}
          </p>
          <div className="mt-2 flex gap-2">
            <Button size="sm" className="h-7 text-xs" onClick={onAnalyze}>
              {t("initProject.analyze")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 text-xs text-muted-foreground"
              onClick={onLater}
            >
              {t("initProject.later")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
