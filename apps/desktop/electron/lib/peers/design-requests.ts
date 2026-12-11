import {
  DESIGN_REMOTE_MAX_ASSET_BYTES,
  DESIGN_REMOTE_MAX_HTML,
  type DesignBoardPatch,
  type DesignNewBoard,
  type DesignPresence,
  type PresenceElement,
} from '@shared/design-remote'
import {
  addDesignBoard,
  getDesign,
  designImageSize,
  ensureDesignWatched,
  removeDesignBoard,
  saveDesignAsset,
  updateDesignBoard,
  writeDesignBoard,
} from '../design/design-store'
import { relayDesignPresence } from './design-presence'

/**
 * A paired desktop EDITS a design canvas of this machine: the same writes the design tab
 * makes locally, reached through the peers connection. The permission check (`control`) already
 * ran in permissions.ts; what is left is validating what a peer sends. Ids and file names go through
 * the same registry and path checks as a local edit (`boardTarget` in design-store), so only a canvas
 * this machine registered can be written, and only inside its folder, under the same lock the
 * agent's design tools take.
 */

type Req = { type: string; [key: string]: unknown }

const str = (v: unknown, max = 4096): string | undefined =>
  typeof v === 'string' && v.length > 0 && v.length <= max ? v : undefined

function need(v: unknown, max?: number): string {
  const s = str(v, max)
  if (!s) throw new Error('invalid')
  return s
}

/** The artboard source may legitimately be empty (an emptied piece), but never huge. */
function html(v: unknown): string {
  if (typeof v !== 'string' || v.length > DESIGN_REMOTE_MAX_HTML) throw new Error('invalid')
  return v
}

const finite = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

export function cleanBoardPatch(raw: unknown): DesignBoardPatch {
  const r = (raw ?? {}) as Record<string, unknown>
  const patch: DesignBoardPatch = {}
  if (typeof r.title === 'string') patch.title = r.title.slice(0, 120)
  for (const key of ['x', 'y', 'w', 'h'] as const) {
    const n = finite(r[key])
    if (n !== undefined) patch[key] = n
  }
  return patch
}

export function cleanNewBoard(raw: unknown): DesignNewBoard {
  const r = (raw ?? {}) as Record<string, unknown>
  const [x, y, w, h] = [finite(r.x), finite(r.y), finite(r.w), finite(r.h)]
  if (x === undefined || y === undefined || w === undefined || h === undefined) throw new Error('invalid')
  return { ...cleanBoardPatch(r), x, y, w, h, ...(r.free === true ? { free: true } : {}) }
}

export function cleanAssetData(raw: unknown): Buffer {
  // base64 is 4 characters per 3 bytes: reject by length before decoding anything.
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > Math.ceil((DESIGN_REMOTE_MAX_ASSET_BYTES * 4) / 3) + 4) throw new Error('invalid')
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) throw new Error('invalid')
  const bytes = Buffer.from(raw, 'base64')
  if (bytes.byteLength === 0 || bytes.byteLength > DESIGN_REMOTE_MAX_ASSET_BYTES) throw new Error('invalid')
  return bytes
}

/** The selected element's box: finite numbers, on an artboard the peer also says it has selected. */
function cleanElement(raw: unknown, files: string[]): { element?: PresenceElement } {
  if (!raw || typeof raw !== 'object') return {}
  const e = raw as Record<string, unknown>
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e6 ? v : null)
  const [x, y, w, h] = [n(e.x), n(e.y), n(e.w), n(e.h)]
  if (typeof e.file !== 'string' || !files.includes(e.file) || x === null || y === null || w === null || h === null || w <= 0 || h <= 0) return {}
  return { element: { file: e.file, x, y, w, h } }
}

/** Who is on the canvas, as a peer says it: bounded and free of control characters. */
export function cleanPresence(req: Req): DesignPresence {
  const files = Array.isArray(req.files)
    ? req.files.filter((f): f is string => typeof f === 'string' && f.length > 0 && f.length <= 500).slice(0, 50)
    : []
  // eslint-disable-next-line no-control-regex
  const name = need(req.name, 200).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40)
  if (!name) throw new Error('invalid')
  return { id: need(req.id, 200), from: need(req.from, 80), name, files, ...cleanElement(req.element, files) }
}

export async function handleDesignRequest(req: Req): Promise<unknown> {
  const id = need(req.id, 200)
  // The agent may change the canvas while this peer is looking at it, and a canvas registered
  // before this launch is not watched until something opens it: watch it now so that the
  // peer hears about it.
  await ensureDesignWatched(id)
  switch (req.type) {
    case 'design:write-board':
      // `baseHash`: the version the editor last read — a different one on disk is a conflict, not a write.
      await writeDesignBoard(id, need(req.file, 500), html(req.html), str(req.baseHash, 64))
      return null
    case 'design:update-board':
      await updateDesignBoard(id, need(req.file, 500), cleanBoardPatch(req.patch))
      return null
    case 'design:add-board': {
      const index = finite(req.index)
      await addDesignBoard(id, need(req.file, 500), html(req.html), cleanNewBoard(req.board), index)
      return null
    }
    case 'design:remove-board':
      await removeDesignBoard(id, need(req.file, 500))
      return null
    case 'design:save-asset': {
      const data = cleanAssetData(req.data)
      const src = await saveDesignAsset(id, str(req.name, 200) ?? 'image.png', data)
      return { src, ...(designImageSize(data) ?? { width: 0, height: 0 }) }
    }
    case 'design:presence': {
      if (!(await getDesign(id))) throw new Error('not_found')
      relayDesignPresence(cleanPresence(req))
      return null
    }
    default:
      throw new Error('invalid')
  }
}
