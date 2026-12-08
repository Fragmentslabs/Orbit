import { create } from "zustand"
import { computerApi } from "@/src/lib/ipc"
import { computerPermissionsOk } from "@/src/components/computer-permissions"
import { useAppSettings } from "@/src/stores/app-settings"
import { useModeOverrides } from "@/src/stores/mode-overrides"

interface ComputerSetupState {
  open: boolean
  /** Conversation (or draft: undefined) that asked for the mode — it is turned on when the setup ends. */
  sessionId: string | null | undefined
  setOpen: (open: boolean) => void
}

export const useComputerSetup = create<ComputerSetupState>((set) => ({
  open: false,
  sessionId: undefined,
  setOpen: (open) => set({ open }),
}))

/**
 * Click on the Computer mode in the composer. Turning it off is immediate; turning it on first checks
 * the consent and the system permissions — if something is missing, the setup dialog opens instead
 * and turns the mode on when it is complete.
 */
export async function toggleComputerMode(sessionId: string | null | undefined, active: boolean): Promise<void> {
  const setMode = useModeOverrides.getState().setMode
  if (active) {
    setMode("computer", sessionId, false)
    return
  }
  const enabled = useAppSettings.getState().settings.computer.enabled
  const status = await computerApi.status().catch(() => null)
  if (enabled && computerPermissionsOk(status)) {
    setMode("computer", sessionId, true)
    return
  }
  useComputerSetup.setState({ open: true, sessionId })
}

/** Setup finished: consent given and the mode applied to the conversation that asked for it. */
export function completeComputerSetup(): void {
  const { sessionId } = useComputerSetup.getState()
  const app = useAppSettings.getState()
  app.update({ computer: { ...app.settings.computer, enabled: true } })
  useModeOverrides.getState().setMode("computer", sessionId, true)
  useComputerSetup.setState({ open: false })
}
