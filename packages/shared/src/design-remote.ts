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
  | { type: "design:write-board"; id: string; file: string; html: string }
  | { type: "design:update-board"; id: string; file: string; patch: DesignBoardPatch }
  | { type: "design:add-board"; id: string; file: string; html: string; board: DesignNewBoard; index?: number }
  | { type: "design:remove-board"; id: string; file: string }
  /** `data` is base64: the peers channel carries JSON. */
  | { type: "design:save-asset"; id: string; name: string; data: string }

export const DESIGN_REQUEST_TYPES: ReadonlySet<string> = new Set<DesignRequest["type"]>([
  "design:write-board",
  "design:update-board",
  "design:add-board",
  "design:remove-board",
  "design:save-asset",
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
