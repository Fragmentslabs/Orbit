import { join } from 'node:path'
import { app, BrowserWindow, globalShortcut, screen, type WebContents } from 'electron'
import { floatAboveFullScreen } from '../float-above-fullscreen'
import {
  OVERLAY_SHORTCUT,
  type OverlayContext,
  type OverlayEvent,
  type OverlaySettings,
} from '@shared/overlay'
import { getAppSettings, onAppSettingsChange } from '../app-settings'
import { getComputerDriver, isComputerAvailable } from '../computer'
import { overlayOpenContext, setOverlayOpenContext } from './open-context'
import { readBarAnchor, writeBarAnchor } from './bar-store'
import { focusedInTextInput } from './focus'
import { anchorAfterDrag, movedAnchor, placeWindow, settleAnchor, validAnchor, type BarAnchor, type Rect } from './geometry'
import { frontmostForeignWindow, readSelectedText } from './selection'
import { claimShortcutOwner, releaseShortcutOwner, shortcutOwnerFile } from './shortcut-owner'

/**
 * The overlay window (⇧⌘space): it comes down at the bottom of the screen, on top of
 * everything, with the persona, the question field and the short answer.
 *
 * Decisions worth recording:
 *  - it is a WINDOW OF ITS OWN, not the main one: the main one is born maximized and
 *    showing/hiding it would cost the flash of a whole window. This one is
 *    transparent, frameless, and stays pre-warmed and hidden;
 *  - in call mode it does NOT steal the focus (`showInactive`): the person stays in
 *    their app, talking — and that app's selection stays readable through AX;
 *  - the selection is read BEFORE showing (in text mode the focus moves here, and
 *    after that the app in the foreground is already Orbit).
 */

export interface OverlayHost {
  /** Preload shared with the app windows. */
  preload: string
  /** Loads the overlay renderer (dev server or file). */
  load: (win: BrowserWindow) => void
}

export const OVERLAY_WIDTH = 660
/** Gap to the left or right edge of the screen (the card's own 8 pt padding comes on top). */
const MARGIN_SIDE = 8
/**
 * Floor for the height: the CLOSED card (~58 pt: persona + field) plus the 8 pt gap
 * above and below. It is a floor, not a size — below this the card is cut by the
 * window and the rounded top corners become a straight line.
 */
const MIN_HEIGHT = 74
const MAX_HEIGHT = 520
/** Collapsed bar: the persona alone in a round card (36 pt persona + 6 pt ring + the 8 pt gap each side). */
export const COMPACT_WIDTH = 64
const COMPACT_HEIGHT = 64
/** Time of the "bye" before the window goes away (the final speech still plays). */
const FAREWELL_MS = 1200

let win: BrowserWindow | null = null
let host: OverlayHost | null = null
let loading: Promise<BrowserWindow> | null = null
let height = MIN_HEIGHT
/**
 * Has the renderer ever reported the real height of the card? Before that only the
 * floor exists; after it, the last measurement is worth more than the floor —
 * shrinking the window on every opening cut the card until the next report.
 */
let measured = false
let shortcutError: string | null = null
/** Monitor chosen at the opening: the panel does not jump screens if the cursor leaves. */
let anchorDisplay: ReturnType<typeof screen.getDisplayNearestPoint> | null = null
/**
 * The renderer has announced that it mounted and already listens to `overlay:open`.
 * Without this handshake, the first ⇧⌘space right after boot could send the context to
 * a page that was still mounting — and the panel opened empty, without the selection.
 */
let rendererReady = false
let resolveReady: (() => void) | null = null
const readyPromise = new Promise<void>((resolve) => {
  resolveReady = resolve
})
/** `before-quit`: that is when the window's close can really close. */
let disposing = false

export function markOverlayReady(): void {
  rendererReady = true
  resolveReady?.()
}

/** Called in before-quit: without this the panel's `close` would block the exit. */
export function disposeOverlay(): void {
  disposing = true
  stopShortcutRetry()
  releaseShortcutOwner(shortcutOwnerPath())
  const target = getOverlayWindow()
  if (target && !target.isDestroyed()) target.destroy()
}
/**
 * Selection read at the OPENING of the panel. In text mode the focus moves here, and
 * apps that do not expose AXSelectedText can no longer be copied (Cmd+C would go to
 * Orbit) — this is the only path for their "translate this".
 */
let lastSelection: { text: string; app: string | null; at: number } | null = null

export function lastOverlaySelection(): { text: string; app: string | null; at: number } | null {
  return lastSelection
}

/** Notes the app and the front window at the opening (see open-context.ts). */
async function captureOpenContext(): Promise<void> {
  const front = await frontmostForeignWindow().catch(() => null)
  setOverlayOpenContext(
    front
      ? { app: front.app.name, bundleId: front.app.bundleId, pid: front.app.pid, windowTitle: front.window?.title ?? null, at: Date.now() }
      : null,
  )
}

export function setupOverlay(next: OverlayHost): void {
  host = next
}

export function getOverlayWindow(): BrowserWindow | null {
  return win && !win.isDestroyed() ? win : null
}

function overlaySettings(): OverlaySettings {
  return getAppSettings().overlay
}

/** Monitor where the cursor is: that is the one the person wants the panel on. */
function targetDisplay() {
  return screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
}

/** Collapsed to the persona alone (the renderer decides and reports it with the height). */
let compact = false
/** Where the person dragged the bar (null = the preset position). Persisted across runs. */
let barAnchor: BarAnchor | null = null
let barAnchorLoaded = false
/** Window bounds when the current drag began. */
let dragStart: Rect | null = null

function barFile(): string {
  return join(app.getPath('userData'), 'overlay-bar.json')
}

function currentAnchor(): BarAnchor | null {
  if (!barAnchorLoaded) {
    barAnchorLoaded = true
    const areas = screen.getAllDisplays().map((display) => display.workArea)
    barAnchor = settleAnchor(validAnchor(readBarAnchor(barFile()), areas), areas, OVERLAY_WIDTH, COMPACT_WIDTH)
  }
  return barAnchor
}

/** Keeps the bottom edge anchored: growing upwards cannot push the panel off screen. */
function place(nextHeight: number): void {
  const target = getOverlayWindow()
  if (!target) return
  const anchor = currentAnchor()
  // A dragged bar lives on the monitor it was dropped on; otherwise, the cursor's.
  const display = anchor ? screen.getDisplayNearestPoint({ x: anchor.x + 8, y: anchor.bottom - 8 }) : (anchorDisplay ?? targetDisplay())
  const floor = compact ? COMPACT_HEIGHT : MIN_HEIGHT
  height = Math.min(MAX_HEIGHT, Math.max(floor, Math.round(nextHeight)))
  target.setBounds(
    placeWindow({
      area: display.workArea,
      width: compact ? COMPACT_WIDTH : OVERLAY_WIDTH,
      height,
      anchor,
      preset: overlaySettings().position,
      marginSide: MARGIN_SIDE,
    }),
  )
}

/** Drag of the bar, driven by the renderer's pointer: the window is not natively movable. */
export function beginOverlayDrag(): void {
  dragStart = getOverlayWindow()?.getBounds() ?? null
}

export function moveOverlayDrag(dx: number, dy: number): void {
  const target = getOverlayWindow()
  if (!target || !dragStart) return
  barAnchor = movedAnchor(dragStart, dx, dy)
  barAnchorLoaded = true
  // Same size, new place: the bounds are clamped to the work area like any other placement.
  place(height)
}

export function endOverlayDrag(): void {
  if (!dragStart) return
  dragStart = null
  // Persist what the clamping actually produced, so the next run starts where the bar IS.
  const target = getOverlayWindow()
  if (target) {
    const bounds = target.getBounds()
    // The bar's resting place, not the card's left edge: a card dropped on the right side
    // folds to the right corner (see anchorAfterDrag).
    barAnchor = anchorAfterDrag(bounds, screen.getDisplayMatching(bounds).workArea, COMPACT_WIDTH)
  }
  writeBarAnchor(barFile(), barAnchor)
}

/** Forgets the dragged position: back to the preset of Preferences → Overlay. */
export function resetOverlayPosition(): void {
  barAnchor = null
  barAnchorLoaded = true
  writeBarAnchor(barFile(), null)
  if (getOverlayWindow()?.isVisible()) place(height)
}

function createWindow(): Promise<BrowserWindow> {
  const existing = getOverlayWindow()
  if (existing) return Promise.resolve(existing)
  if (loading) return loading
  if (!host) return Promise.reject(new Error('setupOverlay() was not called'))

  const created = new BrowserWindow({
    width: OVERLAY_WIDTH,
    height: MIN_HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    // NO `vibrancy`/`backgroundMaterial`: the native material paints the
    // ENTIRE RECTANGLE of the window, and the panel (with a margin for the shadow and a
    // variable height) appeared with a second glass card behind it. There is
    // only one card, drawn in CSS, and the transparency is its alpha.
    webPreferences: {
      preload: host.preload,
      backgroundThrottling: false,
    },
  })
  win = created

  created.setAlwaysOnTop(true, 'floating')
  floatAboveFullScreen(created)
  created.setMenuBarVisibility(false)
  // The person sees the panel; the screenshot does not. It is what lets `see_screen`
  // take the print with the panel in front WITHOUT hiding the window — before, it
  // disappeared for an instant on every print. Side effect (a good one, in most
  // cases): the panel also stays out of manual screenshots and of screen
  // sharing on Zoom/Meet.
  created.setContentProtection(true)
  created.on('closed', () => {
    if (win === created) win = null
    loading = null
  })
  // The panel is not a work window: closing it (Cmd+W) only hides — except
  // when the app exits, when the window has to die with it.
  created.on('close', (event) => {
    if (disposing || created.isDestroyed()) return
    event.preventDefault()
    hideOverlay()
  })
  created.webContents.on('render-process-gone', (_event, details) => {
    console.error(`[overlay] renderer process exited: ${details.reason}`)
  })

  loading = new Promise<BrowserWindow>((resolve) => {
    created.webContents.once('did-finish-load', () => resolve(created))
    host!.load(created)
    // If the page never finishes loading, the promise cannot hold the
    // shortcut forever.
    setTimeout(() => resolve(created), 4000)
  })
  place(MIN_HEIGHT)
  return loading
}

/** Creates the hidden window at boot: the first ⇧⌘space must be instant. */
export function prewarmOverlay(): void {
  if (!overlaySettings().enabled) return
  void createWindow().catch(() => undefined)
}

/** Is the voice ready for the overlay to open talking? (TTS and dictation on) */
function callReady(): boolean {
  const voice = getAppSettings().voice
  return voice.tts.enabled && voice.stt.enabled
}

export async function openOverlay(options?: { call?: boolean }): Promise<void> {
  const target = await createWindow().catch(() => null)
  if (!target || target.isDestroyed()) return
  // First opening: wait for the renderer to mount (it announces it via overlay:ready).
  if (!rendererReady) {
    await Promise.race([readyPromise, new Promise((resolve) => setTimeout(resolve, 1500))])
  }

  anchorDisplay = targetDisplay()
  orbitWasActive = BrowserWindow.getAllWindows().some((other) => other !== target && !other.isDestroyed() && other.isFocused())
  const settings = overlaySettings()
  const call = options?.call ?? (settings.openInCall && callReady())

  const context: OverlayContext = {
    call,
    // The selection arrives in a second event: reading it here would cost two `osascript`
    // (~200-400 ms) in front of a shortcut that has to be instant.
    selection: null,
    selectionApp: null,
    settings,
    at: Date.now(),
  }

  // Re-anchors on the cursor monitor WITHOUT shrinking to the floor: a window smaller
  // than the card cuts its top and the top corners come out straight. After the first
  // measurement the last height applies; the renderer reports the exact one as soon as
  // it opens and the extra gap stays transparent (the window has no background).
  // With the reduced bar on, it is the default on opening too: the renderer opens it up
  // when there is something to show, or on hover/click.
  compact = settings.collapsible
  place(compact ? COMPACT_HEIGHT : measured ? height : MIN_HEIGHT)
  if (!target.isVisible()) {
    if (call) target.showInactive()
    else {
      target.show()
      target.focus()
    }
  }
  target.setAlwaysOnTop(true, 'floating')
  target.webContents.send('overlay:open', context)

  // In parallel with the selection and out of the shortcut's path: the panel is already open.
  void captureOpenContext().catch(() => undefined)
  const inTextInput = settings.quick.chips ? focusedInTextInput().catch(() => false) : Promise.resolve(false)
  void Promise.all([readSelectedText().catch(() => null), inTextInput]).then(([selection, editable]) => {
    lastSelection = selection ? { text: selection.text, app: selection.app, at: Date.now() } : null
    const current = getOverlayWindow()
    if (!current || !current.isVisible()) return
    current.webContents.send('overlay:event', {
      type: 'selection',
      text: selection?.text ?? null,
      app: selection?.app ?? null,
      inTextInput: editable,
    } satisfies OverlayEvent)
  })
}

/**
 * Was an Orbit window in use when the panel opened? If so, that is where the focus
 * returns on close; if not, the person was in another app.
 */
let orbitWasActive = false

/**
 * Closing the panel cannot let macOS choose who activates: when hiding the window
 * that has the focus, it brings Orbit's main one to the front and only then the
 * person goes back to the previous app — a flash. That is why the focus is given
 * back to the app the person was in BEFORE the panel goes away.
 */
async function giveFocusBack(closing: BrowserWindow): Promise<void> {
  if (process.platform !== 'darwin' || orbitWasActive) return
  const front = overlayOpenContext()
  if (front && isComputerAvailable()) {
    await getComputerDriver().act({ op: 'activate', pid: front.pid }).catch(() => undefined)
    return
  }
  // Without knowing where the person was: if only the panel was visible, hiding the
  // app gives the focus back to the previous one; with the main window visible, it leaves it.
  const othersVisible = BrowserWindow.getAllWindows().some((other) => other !== closing && !other.isDestroyed() && other.isVisible())
  if (!othersVisible) app.hide()
}

export function hideOverlay(): void {
  const target = getOverlayWindow()
  if (!target) return
  const hadFocus = target.isFocused()
  target.webContents.send('overlay:event', { type: 'hangup', reason: 'dismissed' } satisfies OverlayEvent)
  if (!hadFocus) {
    target.hide()
    return
  }
  void giveFocusBack(target).finally(() => {
    if (!target.isDestroyed()) target.hide()
  })
}

export function toggleOverlay(options?: { call?: boolean }): void {
  const target = getOverlayWindow()
  if (target?.isVisible()) hideOverlay()
  else void openOverlay(options)
}

/** The renderer measures the content and asks for the height; the window follows. */
export function resizeOverlay(nextHeight: number, collapsed = false): void {
  if (!getOverlayWindow()) return
  measured = true
  compact = collapsed
  place(nextHeight)
}

/** Chat events reach the overlay too — it may be the one that asked the question. */
export function forwardToOverlay(channel: string, payload: unknown): void {
  const target = getOverlayWindow()
  if (!target) return
  const contents: WebContents = target.webContents
  if (!contents.isDestroyed()) contents.send(channel, payload)
}

/**
 * The `end_call` tool is valid anywhere a spoken conversation exists: in the overlay
 * (which goes away) and in call mode of the main window (which goes back to text).
 * One event, every renderer listens to it.
 */
export function endCallEverywhere(reason?: string): void {
  for (const other of BrowserWindow.getAllWindows()) {
    if (!other.isDestroyed()) other.webContents.send('voice:hangup', reason ?? null)
  }
  endOverlayCall(reason)
}

/**
 * The agent ended the conversation ("it was nothing, bye Orbit"): it turns off the
 * listening and makes the panel go away. The delay lets the goodbye be spoken.
 */
export function endOverlayCall(reason?: string): void {
  const target = getOverlayWindow()
  if (!target) return
  target.webContents.send('overlay:event', { type: 'hangup', reason } satisfies OverlayEvent)
  setTimeout(() => {
    const current = getOverlayWindow()
    if (current?.isVisible()) current.hide()
  }, FAREWELL_MS)
}

/** The shortcut owner file, shared by every profile (installed and dev run side by side). */
function shortcutOwnerPath(): string {
  return shortcutOwnerFile(app.getPath('appData'))
}

let shortcutRetry: ReturnType<typeof setInterval> | null = null

function stopShortcutRetry(): void {
  if (shortcutRetry) {
    clearInterval(shortcutRetry)
    shortcutRetry = null
  }
}

/** Registers the global shortcut according to the preferences. Returns the conflict, if any. */
export function syncOverlayShortcut(): { ok: boolean; error?: string } {
  stopShortcutRetry()
  globalShortcut.unregister(OVERLAY_SHORTCUT)
  shortcutError = null
  const file = shortcutOwnerPath()
  if (!overlaySettings().enabled) {
    releaseShortcutOwner(file)
    return { ok: true }
  }
  const claim = claimShortcutOwner(file, app.isPackaged ? 'Orbit' : 'Orbit (dev)')
  if ('blockedBy' in claim) {
    shortcutError = 'otherInstance'
    // Now and then: when the instance that owns the shortcut goes away, this one takes it.
    shortcutRetry = setInterval(() => {
      if (overlaySettings().enabled) syncOverlayShortcut()
    }, 3000)
    return { ok: false, error: shortcutError }
  }
  try {
    const registered = globalShortcut.register(OVERLAY_SHORTCUT, () => toggleOverlay())
    if (!registered) {
      shortcutError = 'inUse'
      releaseShortcutOwner(file)
      return { ok: false, error: shortcutError }
    }
    return { ok: true }
  } catch (err) {
    shortcutError = err instanceof Error ? err.message : String(err)
    releaseShortcutOwner(file)
    return { ok: false, error: shortcutError }
  }
}

export function overlayShortcutStatus(): { shortcut: string; ok: boolean; error?: string } {
  const enabled = overlaySettings().enabled
  return {
    shortcut: OVERLAY_SHORTCUT,
    ok: !enabled || (!shortcutError && globalShortcut.isRegistered(OVERLAY_SHORTCUT)),
    error: shortcutError ?? undefined,
  }
}

/** Preferences changing with the panel open: shortcut, opacity and persona live. */
export function watchOverlaySettings(): void {
  onAppSettingsChange((next, prev) => {
    if (next.overlay.enabled !== prev.overlay.enabled) {
      syncOverlayShortcut()
      // Turning the shortcut off takes the panel with it: that key is what opened it.
      if (!next.overlay.enabled) hideOverlay()
    }
    if (!getOverlayWindow()) return
    // The panel is open: it slides to the new side right away.
    // Choosing a preset again drops the dragged position.
    if (next.overlay.position !== prev.overlay.position) resetOverlayPosition()
    if (next.overlay.position !== prev.overlay.position && win?.isVisible()) place(height)
    // Any change in the block counts, including the MODEL: the window is
    // pre-warmed and does not reload on every opening, so without this relay it
    // would keep the model chosen at boot.
    if (JSON.stringify(next.overlay) !== JSON.stringify(prev.overlay)) {
      forwardToOverlay('overlay:event', { type: 'settings', settings: next.overlay } satisfies OverlayEvent)
    }
  })
}
