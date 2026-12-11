/**
 * Editing the design canvas of ANOTHER desktop, over the peers connection.
 *
 * The files stay on the machine that owns them: the editing machine asks, the owner writes
 * (under the same canvas lock the agent's design tools take) and tells every full-control
 * desktop what changed (`design:event`), so a tab open on either side reloads the artboards
 * that moved. Every request here needs the `control` grant and only a desktop makes it.
 */

export interface DesignBoardPatch {
  title?: string
  x?: number
  y?: number
  w?: number
  h?: number
}

export interface DesignNewBoard extends DesignBoardPatch {
  x: number
  y: number
  w: number
  h: number
  free?: boolean
}

export type DesignRequest =
  /** `baseHash`: the version of the file the editor last read; a different one on disk is a conflict. */
  | { type: "design:write-board"; id: string; file: string; html: string; baseHash?: string }
  | { type: "design:update-board"; id: string; file: string; patch: DesignBoardPatch }
  | { type: "design:add-board"; id: string; file: string; html: string; board: DesignNewBoard; index?: number }
  | { type: "design:remove-board"; id: string; file: string }
  /** `data` is base64: the peers channel carries JSON. */
  | { type: "design:save-asset"; id: string; name: string; data: string }
  /** Which artboards this machine has selected on that canvas (none = left it): heartbeat while selected. */
  | { type: "design:presence"; id: string; from: string; name: string; files: string[]; element?: PresenceElement }

export const DESIGN_REQUEST_TYPES: ReadonlySet<string> = new Set<DesignRequest["type"]>([
  "design:write-board",
  "design:update-board",
  "design:add-board",
  "design:remove-board",
  "design:save-asset",
  "design:presence",
])

export function isDesignRequestType(type: string): boolean {
  return DESIGN_REQUEST_TYPES.has(type)
}

/** What the owner pushes when a canvas changed on its disk. */
export interface DesignChangedEvent {
  id: string
  /** Names relative to the canvas folder; empty = could not tell, reload everything. */
  files?: string[]
}

/**
 * One peers message is capped at 2 MiB, and base64 grows a file by a third: a picture beyond this
 * cannot travel in a single request.
 */
export const DESIGN_REMOTE_MAX_ASSET_BYTES = 1_400_000
/** An artboard's source, in characters. */
export const DESIGN_REMOTE_MAX_HTML = 1_500_000

/** The element a machine has selected: its box in the artboard's own coordinates. */
export interface PresenceElement {
  file: string
  x: number
  y: number
  w: number
  h: number
}

/** Who else has artboards of a canvas selected, as the renderer shows it. */
export interface DesignPresence {
  id: string
  /** The machine (its peer id): one entry per machine, replaced by each heartbeat. */
  from: string
  /** What to call it on screen (the computer's name). */
  name: string
  /** The artboards it has selected; empty = it left the canvas. */
  files: string[]
  /** Set when it has a single element selected: the outline is drawn on it instead of the whole artboard. */
  element?: PresenceElement
}

/** A presence is forgotten when its heartbeat stops this long. */
export const DESIGN_PRESENCE_TTL_MS = 25_000
/** How often a machine repeats its selection while it holds one. */
export const DESIGN_PRESENCE_HEARTBEAT_MS = 10_000

/** The error a write throws when the artboard changed under the writer (see DesignRequest.baseHash). */
export const DESIGN_CONFLICT_CODE = "design_conflict"
