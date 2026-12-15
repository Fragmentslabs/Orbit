/**
 * Orbit overlay: the window that comes down at the bottom of the screen through the global
 * shortcut (⇧⌘space) to ask, translate what is selected or talk by
 * voice without leaving what the person is doing.
 *
 * Only the contract lives here (preferences + the context the main hands to the
 * renderer when opening). The behavior lives in electron/lib/overlay and in
 * src/components/overlay.
 */

import type { PermissionMode } from "./chat"

/** How the overlay opens: with the text field or straight into call mode. */
export type OverlayOpenMode = "text" | "call"

/** Where the panel sits along the bottom edge of the screen. */
export type OverlayPosition = "left" | "center" | "right"

export const OVERLAY_POSITIONS: readonly OverlayPosition[] = ["left", "center", "right"]

export const OVERLAY_PERMISSIONS: readonly PermissionMode[] = ["ask", "approve", "full"]

export interface OverlaySettings {
  /** Horizontal place of the panel on the screen. */
  position: OverlayPosition
  /** Global shortcut on. Off, the overlay only opens from the menu/Preferences. */
  enabled: boolean
  /** Opens already in call mode (requires TTS and dictation on in Preferences → Voice). */
  openInCall: boolean
  /**
   * Model of this mode. `null` = the model selected in the conversation (the same
   * global default of the app).
   */
  model: { providerId: string; modelId: string } | null
  /**
   * Vision mode: the captured screen goes to the vision model (the same one from the
   * vision Preferences, global), which returns a text description. It is the
   * default path because it works with any main model — and it is the only
   * one that sees when the panel model is text only.
   *
   * Off, the image goes straight to the panel model, and only if it has
   * vision; without either, the agent says it cannot look at the screen.
   */
  vision: boolean
  /** Opacity of the panel background (1 = solid). The text never becomes translucent. */
  opacity: number
  /**
   * Modes of the panel. They are its own: the overlay never reads what is on in the chats.
   * `web` = web search and the browser together (one toggle, like the rest of the app), `memory` =
   * Orbit's memory, `computer` = Computer Use (it still needs the switch in Preferences →
   * Computer). Vision is `vision` above.
   */
  modes: OverlayModes
  /**
   * Autonomy of the panel — the same three levels as the Composer's selector (`ask` asks before
   * sensitive actions, `approve` = "Autonomy" runs on its own and only critical ones ask, `full` =
   * "Unrestricted" never asks; the safety floor stays). It is the panel's own: the overlay never
   * reads the level of the chats, and it has no per-chat selector.
   */
  permission: PermissionMode
  /** Instant local answers: no model, no chat turn. */
  quick: OverlayQuick
  /**
   * The panel shrinks to the persona alone while idle and opens on hover (or when there is
   * something to show). It can be dragged either way; the position is remembered.
   */
  collapsible: boolean
  /**
   * Local intent router: simple commands ("open Figma", "turn the volume down") run right away,
   * with no model turn. Off by default; anything it is unsure about goes to the chat unchanged.
   */
  router: boolean
}

export interface OverlayQuick {
  /** Arithmetic ("2 + 3", "15% of 200") is answered locally, instantly. */
  math: boolean
  /** Suggestion chips (translate, explain, improve writing…) for the selected text. */
  chips: boolean
}

export interface OverlayModes {
  web: boolean
  memory: boolean
  computer: boolean
}

/**
 * Default shortcut. Cmd+Space is the macOS Spotlight; Shift+Cmd+Space is free
 * and it is what most overlay assistants use.
 */
export const OVERLAY_SHORTCUT = "CommandOrControl+Shift+Space"

export const OVERLAY_SHORTCUT_LABEL: Record<string, string> = {
  darwin: "⇧⌘Space",
  win32: "Ctrl+Shift+Space",
  linux: "Ctrl+Shift+Space",
}

/** Opacity floor: below that the panel vanishes over a light wallpaper. */
export const OVERLAY_OPACITY_MIN = 0.5

export const OVERLAY_DEFAULTS: OverlaySettings = {
  position: "center",
  enabled: true,
  // Opens speaking: that is what the shortcut exists for — asking in passing, without
  // stopping what one is doing. Without speech and dictation on (or with the voice
  // model absent) the panel falls back to the text field, with the warning of the reason.
  openInCall: true,
  model: null,
  // Looking at the screen is what the shortcut serves most, and Vision mode is the
  // only path that works with any main model — including a text-only
  // one. With no vision model chosen, the screen stays unreadable to the
  // agent, and it is instructed to say so instead of guessing.
  vision: true,
  opacity: 0.94,
  // A quick question often needs the web and what Orbit already knows about the person.
  // Computer Use counted before this switch existed: it stays on.
  modes: { web: true, memory: true, computer: true },
  // A quick question from a shortcut should not stop at a permission card: the panel is a
  // one-line surface. Critical actions still ask, so this is "Autonomy", not "Unrestricted".
  permission: "approve",
  quick: { math: true, chips: true },
  collapsible: false,
  router: false,
}

/** Completes a partial/old block, discarding values outside the domain. */
export function normalizeOverlaySettings(raw: unknown): OverlaySettings {
  const value = (raw && typeof raw === "object" ? raw : {}) as Partial<OverlaySettings>
  const model =
    value.model &&
    typeof value.model === "object" &&
    typeof (value.model as { providerId?: unknown }).providerId === "string" &&
    typeof (value.model as { modelId?: unknown }).modelId === "string"
      ? {
          providerId: (value.model as { providerId: string }).providerId,
          modelId: (value.model as { modelId: string }).modelId,
        }
      : null
  const modes = (value.modes && typeof value.modes === "object" ? value.modes : {}) as Partial<OverlayModes>
  const quick = (value.quick && typeof value.quick === "object" ? value.quick : {}) as Partial<OverlayQuick>
  const opacity =
    typeof value.opacity === "number" && Number.isFinite(value.opacity)
      ? Math.min(1, Math.max(OVERLAY_OPACITY_MIN, value.opacity))
      : OVERLAY_DEFAULTS.opacity
  return {
    position: OVERLAY_POSITIONS.includes(value.position as OverlayPosition)
      ? (value.position as OverlayPosition)
      : OVERLAY_DEFAULTS.position,
    enabled: typeof value.enabled === "boolean" ? value.enabled : OVERLAY_DEFAULTS.enabled,
    openInCall: typeof value.openInCall === "boolean" ? value.openInCall : OVERLAY_DEFAULTS.openInCall,
    model,
    vision: typeof value.vision === "boolean" ? value.vision : OVERLAY_DEFAULTS.vision,
    opacity,
    permission: OVERLAY_PERMISSIONS.includes(value.permission as PermissionMode)
      ? (value.permission as PermissionMode)
      : OVERLAY_DEFAULTS.permission,
    collapsible: typeof value.collapsible === "boolean" ? value.collapsible : OVERLAY_DEFAULTS.collapsible,
    router: typeof value.router === "boolean" ? value.router : OVERLAY_DEFAULTS.router,
    quick: {
      math: typeof quick.math === "boolean" ? quick.math : OVERLAY_DEFAULTS.quick.math,
      chips: typeof quick.chips === "boolean" ? quick.chips : OVERLAY_DEFAULTS.quick.chips,
    },
    modes: {
      web: typeof modes.web === "boolean" ? modes.web : OVERLAY_DEFAULTS.modes.web,
      memory: typeof modes.memory === "boolean" ? modes.memory : OVERLAY_DEFAULTS.modes.memory,
      computer: typeof modes.computer === "boolean" ? modes.computer : OVERLAY_DEFAULTS.modes.computer,
    },
  }
}

/**
 * What the main hands to the renderer when the overlay opens. The selection is read
 * BEFORE the window receives focus — after that the foreground app is already
 * Orbit, and there is no other selection to read anymore.
 */
export interface OverlayContext {
  /** Did it open in call mode? */
  call: boolean
  /** Text selected in the app that was in front (null = nothing selected). */
  selection: string | null
  /** App the selection came from, to show where the text came out of. */
  selectionApp: string | null
  settings: OverlaySettings
  at: number
}

/** Events from the main to the overlay. */
export type OverlayEvent =
  /** The agent ended the conversation ("bye, Orbit") — the UI hangs up the call. */
  | { type: "hangup"; reason?: string }
  /** Preferences changed with the overlay open (opacity, persona, model). */
  | { type: "settings"; settings: OverlaySettings }
  /** The selection read after the opening (the panel does not wait for `osascript`). */
  | { type: "selection"; text: string | null; app: string | null; inTextInput?: boolean }
