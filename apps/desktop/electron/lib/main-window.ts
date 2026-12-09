import { BrowserWindow } from 'electron'
import { getOverlayWindow } from './overlay/window'

/**
 * The app's main window, for code that runs a chat turn on behalf of someone who is not
 * in it (a paired phone or desktop, a computer task waking a chat).
 *
 * `BrowserWindow.getAllWindows()[0]` is NOT it: the overlay is pre-warmed before the main
 * window exists, so it comes first, and a turn started that way streams its events to the
 * overlay only — the conversation open in the main window never saw the message.
 */
let provider: (() => BrowserWindow | null) | null = null

/** main.ts registers how to read its window reference (it changes when the window is reopened). */
export function registerMainWindow(read: () => BrowserWindow | null): void {
  provider = read
}

export function getMainWindow(): BrowserWindow | null {
  const registered = provider?.()
  if (registered && !registered.isDestroyed()) return registered
  const overlay = getOverlayWindow()
  return BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w !== overlay) ?? null
}
