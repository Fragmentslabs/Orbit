import { app, BrowserWindow, ipcMain } from 'electron'
import path from 'node:path'
import type { LabSectionId, LabSettings } from '@shared/lab'
import { LAB_SECTIONS } from '@shared/lab'
import { LabSettingsStore } from './settings'

/**
 * IPC of the Lab itself (the tab around the sections):
 *
 *   invoke "lab:settings"        -> LabSettings
 *   invoke "lab:set-activated"   { section, activated }  -> LabSettings
 *   event  "lab:settings"        -> LabSettings          (after any change)
 *
 * A section announces its own activation changes to the listeners registered with
 * `onLabSettingsChanged` (the voice section refreshes what the chat tools see).
 */

let store: LabSettingsStore | null = null
const listeners = new Set<(settings: LabSettings) => void>()

export function getLabSettingsStore(): LabSettingsStore {
  store ??= new LabSettingsStore(path.join(app.getPath('userData'), 'lab-settings.json'))
  return store
}

export function onLabSettingsChanged(listener: (settings: LabSettings) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function announce(settings: LabSettings): LabSettings {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('lab:settings', settings)
  }
  for (const listener of listeners) listener(settings)
  return settings
}

export function registerLabIpc(): void {
  ipcMain.handle('lab:settings', () => getLabSettingsStore().get())
  ipcMain.handle('lab:set-activated', async (_event, payload: { section: LabSectionId; activated: boolean }) => {
    if (!LAB_SECTIONS.includes(payload.section)) throw new Error(`unknown Lab section: ${payload.section}`)
    return announce(await getLabSettingsStore().setActivated(payload.section, payload.activated === true))
  })
}
