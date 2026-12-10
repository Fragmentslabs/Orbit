import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type {
  MotionRemoteExportResponse,
  MotionRemoteRenderOptions,
  MotionRemoteRenderResponse,
  MotionRemoteRenderStarted,
} from '@shared/motion-remote'
import { ensureMotionWatched, getMotion, renderRegisteredMotion, type MotionRenderRequest } from '../video/motion-store'
import { motionLayersResult } from '../video/motion-layers-result'
import { exportMotionProject } from '../video/motion-project'
import { forwardMotionProgress, forwardMotionRenderDone } from '../companion-server'
import { registerTransfer } from './transfers'

/**
 * A paired desktop measures, renders and saves as a project a composition of THIS machine. The
 * permission check (`control` for render and export, a plain view for the layers) already ran in
 * permissions.ts; what is left is validating what a peer sends and never letting it choose a path:
 * the render goes to the piece's own folder (never `saveAs`/`output`, which are for the person at
 * this machine and for the agent) and the result leaves only as a transfer token.
 */

type Req = { type: string; [key: string]: unknown }

const str = (v: unknown, max = 4096): string | undefined =>
  typeof v === 'string' && v.length > 0 && v.length <= max ? v : undefined

function need(v: unknown, max?: number): string {
  const s = str(v, max)
  if (!s) throw new Error('invalid')
  return s
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)

const QUALITIES = new Set(['high', 'balanced', 'small'])

/** Only the knobs of the tab's modal, typed; no destination of any kind. */
export function cleanRenderOptions(raw: unknown): MotionRenderRequest {
  const r = (raw ?? {}) as MotionRemoteRenderOptions & Record<string, unknown>
  const out: MotionRenderRequest = {}
  if (typeof r.format === 'string' && r.format.length <= 20) out.format = r.format as MotionRenderRequest['format']
  if (typeof r.transparent === 'boolean') out.transparent = r.transparent
  if (typeof r.separateAudio === 'boolean') out.separateAudio = r.separateAudio
  for (const key of ['bands', 'width', 'height', 'fps', 'duration'] as const) {
    const n = num(r[key])
    if (n !== undefined) out[key] = n
  }
  if (typeof r.quality === 'string' && QUALITIES.has(r.quality)) out.quality = r.quality as MotionRenderRequest['quality']
  if (r.props && typeof r.props === 'object' && !Array.isArray(r.props)) out.props = r.props as Record<string, unknown>
  return out
}

/** One render of a piece at a time: a second request would write over the first one's file. */
const rendering = new Set<string>()

export async function handleMotionRequest(req: Req): Promise<unknown> {
  const id = need(req.id, 200)
  if (!(await getMotion(id))) throw new Error('not_found')
  // A piece registered before this launch is not watched until something opens it, and the peer
  // must hear about the agent's changes.
  await ensureMotionWatched(id)
  switch (req.type) {
    case 'piece:layers':
      return motionLayersResult(id)
    case 'piece:render': {
      if (rendering.has(id)) throw new Error('already_rendering')
      const options = cleanRenderOptions(req.options)
      rendering.add(id)
      // A render takes minutes, longer than one request may wait: it starts here and the peer is told
      // how it goes (progress) and how it ends (render-done), with the result as a transfer to download.
      void (async () => {
        try {
          const result = await renderRegisteredMotion(id, options, (frame, total) => forwardMotionProgress({ id, frame, total }))
          const video = await registerTransfer(result.path)
          const audio = result.audioPath ? await registerTransfer(result.audioPath).catch(() => null) : null
          const response: MotionRemoteRenderResponse = {
            width: result.width,
            height: result.height,
            fps: result.fps,
            duration: result.duration,
            frames: result.frames,
            video,
            ...(audio ? { audio } : {}),
          }
          forwardMotionRenderDone({ id, ok: true, response })
        } catch (err) {
          forwardMotionRenderDone({ id, ok: false, error: err instanceof Error ? err.message : String(err) })
        } finally {
          rendering.delete(id)
        }
      })()
      return { started: true } satisfies MotionRemoteRenderStarted
    }
    case 'piece:export': {
      const project = await exportMotionProject(id)
      // The zip is built in memory; it is written once to a temporary file so that it can be streamed.
      const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'orbit-motion-export-'))
      const file = path.join(dir, path.basename(project.name))
      await fsp.writeFile(file, project.buffer)
      const zip = await registerTransfer(file, { temporary: true })
      const response: MotionRemoteExportResponse = { files: project.files, zip }
      return response
    }
    default:
      throw new Error('invalid')
  }
}
