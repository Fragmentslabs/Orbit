import { BrowserWindow, type IpcMain, shell } from 'electron'
import type { RuntimeId, RuntimeStatus } from '@shared/agent-runtimes'
import { allRuntimeStatuses, runtimeCli, runtimeDriver, runtimeStatus } from './registry'
import type { SignInHandle } from './types'
import { startRuntimeConnectionWatch } from './connection-watch'
import { onRuntimeUsage } from './usage-store'

/**
 * The renderer's view of the runtimes: what is installed and signed in, and the sign-in.
 * The sign-in is the CLI's own (`claude auth login` opens the provider's page in the
 * browser); Orbit only starts it, waits for it and reads the state again.
 */

const signIns = new Map<RuntimeId, SignInHandle>()

export function registerRuntimesIpc(ipcMain: IpcMain): void {
  // Every window learns the new plan reading when a turn reports it.
  onRuntimeUsage((id, usage) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('runtimes:usage', { id, usage })
    }
  })

  // A connected plan that cannot be reconnected on its own: the window shows a toast.
  startRuntimeConnectionWatch((lost) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('runtimes:connection-lost', lost)
    }
  })

  ipcMain.handle('runtimes:list', (_event, refresh?: boolean): Promise<RuntimeStatus[]> => allRuntimeStatuses(refresh === true))

  ipcMain.handle('runtimes:sign-in', async (event, id: RuntimeId): Promise<RuntimeStatus | null> => {
    const driver = runtimeDriver(id)
    if (!driver?.signIn) throw new Error('This agent needs no sign-in from Orbit.')
    if (signIns.has(id)) throw new Error('A sign-in is already running.')
    const cli = await runtimeCli(driver, true)
    if (!cli) throw new Error(`${driver.label} is not installed on this computer.`)
    const handle = driver.signIn(cli, (prompt) => {
      // Only a page on https: the address comes from the CLI's output.
      const url = prompt.url && /^https:\/\//iu.test(prompt.url) ? prompt.url : undefined
      if (url && prompt.openUrl) void shell.openExternal(url)
      event.sender.send('runtimes:sign-in-prompt', { id, prompt: { ...(url ? { url } : {}), ...(prompt.code ? { code: prompt.code } : {}) } })
    })
    signIns.set(id, handle)
    try {
      await handle.done
    } finally {
      signIns.delete(id)
    }
    return runtimeStatus(id, true)
  })

  ipcMain.handle('runtimes:sign-in-code', (_event, id: RuntimeId, code: unknown): void => {
    if (typeof code !== 'string') return
    signIns.get(id)?.submitCode?.(code)
  })

  ipcMain.handle('runtimes:cancel-sign-in', (_event, id: RuntimeId): void => {
    signIns.get(id)?.cancel()
  })
}
