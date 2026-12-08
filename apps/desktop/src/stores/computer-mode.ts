import { isComputerPlatform } from "@shared/computer"
import { windowApi } from "@/src/lib/ipc"
import { useAppSettings } from "@/src/stores/app-settings"
import { useModeActive } from "@/src/stores/mode-overrides"

/**
 * Computer mode of the conversation. The button is always in the composer on supported platforms; the
 * first click runs the setup (permissions + consent, see computer-setup.ts), which sets
 * `computer.enabled`. The conversation toggle decides whether the mode applies in this chat —
 * and it starts off in every new chat (there is no global default for it).
 */
export function useComputerMode(sessionId?: string | null): { visible: boolean; active: boolean } {
  const enabled = useAppSettings((s) => s.settings.computer.enabled)
  const visible = isComputerPlatform(windowApi.platform)
  const active = useModeActive("computer", sessionId, false)
  return { visible, active: visible && enabled && active }
}
