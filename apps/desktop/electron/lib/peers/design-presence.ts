import { BrowserWindow } from 'electron'
import type { DesignPresence } from '@shared/design-remote'
import { forwardDesignPresence } from '../companion-server'

/** Renderer channel: who else has artboards of an open canvas selected. */
export const DESIGN_PRESENCE_CHANNEL = 'design:presence'

/** Tells this computer's own windows about a presence. */
export function showDesignPresence(presence: DesignPresence): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(DESIGN_PRESENCE_CHANNEL, presence)
  }
}

/**
 * A presence reached the machine that owns the canvas: its own windows show it, and every other
 * paired desktop is told (the sender's echo is dropped on arrival, by `from`), so that three
 * machines on one canvas all see one another.
 */
export function relayDesignPresence(presence: DesignPresence): void {
  console.log(`[Presence] ${presence.name} has ${presence.files.length} artboard(s) of ${presence.id} selected`)
  showDesignPresence(presence)
  forwardDesignPresence(presence)
}
