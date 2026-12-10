/**
 * The motion tab of ANOTHER desktop, over the peers connection.
 *
 * A composition is a folder the agent writes on the machine that owns it; the tab only presents it,
 * measures it, renders it and saves it as a project. For a piece of a paired desktop:
 * - the layers and the soundtrack are measured THERE (`piece:layers`, a view like the other `piece:*`);
 * - the render runs THERE (`piece:render`) and the video is brought here, because the files and the
 *   CPU that knows how to draw them are on the owner. A render takes minutes, longer than a request may
 *   wait, so the request only starts it: the owner reports `motion:progress` while it runs and
 *   `motion:render-done` (the result, or the error) when it ends;
 * - "save project" builds the zip THERE (`piece:export`) and brings it here;
 * - the owner tells every full-control desktop when the folder changes (`motion:event`) and how far a
 *   render is (`motion:progress`), so an open tab reloads and the progress line moves.
 *
 * Render and export need the `control` grant and only a desktop makes them. Their output travels as a
 * `transfer`: the owner keeps the produced file under a one-time token for a short while and the
 * editing side streams it through the pinned connection (`/peer/file/transfer/<token>`), so a video
 * of any size never has to fit in one message.
 */

export interface MotionRemoteRenderOptions {
  format?: string
  transparent?: boolean
  bands?: number
  width?: number
  height?: number
  fps?: number
  duration?: number
  quality?: string
  separateAudio?: boolean
  props?: Record<string, unknown>
}

export type MotionRemoteRequest =
  | { type: "piece:layers"; id: string }
  | { type: "piece:render"; id: string; options?: MotionRemoteRenderOptions }
  | { type: "piece:export"; id: string }

export const MOTION_VIEW_REQUEST_TYPES: ReadonlySet<string> = new Set<MotionRemoteRequest["type"]>(["piece:layers"])
export const MOTION_CONTROL_REQUEST_TYPES: ReadonlySet<string> = new Set<MotionRemoteRequest["type"]>(["piece:render", "piece:export"])

export function isMotionRequestType(type: string): boolean {
  return MOTION_VIEW_REQUEST_TYPES.has(type) || MOTION_CONTROL_REQUEST_TYPES.has(type)
}

/** A file the owner keeps for the other machine to download once. */
export interface RemoteTransfer {
  token: string
  /** Suggested file name, with the extension. */
  name: string
  size: number
}

export interface MotionRemoteRenderResponse {
  width: number
  height: number
  fps: number
  duration: number
  frames: number
  video: RemoteTransfer
  /** The WAV of the soundtrack, when the render asked for it and the piece has sound. */
  audio?: RemoteTransfer
}

export interface MotionRemoteExportResponse {
  files: number
  zip: RemoteTransfer
}

/** The answer to `piece:render`: the render runs on after it, and `motion:render-done` ends it. */
export interface MotionRemoteRenderStarted {
  started: true
}

/** How a render the owner runs for a paired desktop ended. */
export interface MotionRenderDoneEvent {
  id: string
  ok: boolean
  response?: MotionRemoteRenderResponse
  error?: string
}

/** What the owner pushes when a composition's folder changed on its disk. */
export interface MotionChangedEvent {
  id: string
}

export interface MotionProgressEvent {
  id: string
  frame: number
  total: number
}
