import os from 'node:os'
import { app, BrowserWindow, ipcMain } from 'electron'
import type { ChatMessage } from '@shared/chat'
import type { MediaEntry, MediaUsage } from '@shared/media'
import {
  PEER_PORT,
  isPeerId,
  normalizeGrants,
  parseRemoteSessionId,
  type DiscoveredPeer,
  type PeersEvent,
  type PeersSnapshot,
  type RemoteFileContent,
  type RemoteFileTree,
  type RemoteSendExtras,
  type RemotePieceKind,
  type RemotePieceRef,
  type RemotePieceResolved,
} from '@shared/peers'
import { dataDir, readJson, writeJson } from '../storage'
import { getLocalIp, listGrantedDevices, revokeDevice } from '../companion-server'
import { panelDesignPreview, panelMotionPreview, panelSlidesPreview } from '../panel-browser'
import { DESIGN_CHANGED_CHANNEL } from '../design/design-store'
import { showDesignPresence } from './design-presence'
import { forwardDesignPresence } from '../companion-server'
import { MOTION_CHANGED_CHANNEL, MOTION_PROGRESS_CHANNEL } from '../video/motion-store'
import type { DesignRequest, PresenceElement } from '@shared/design-remote'
import type {
  MotionRemoteExportResponse,
  MotionRemoteRenderOptions,
  MotionRemoteRenderStarted,
  MotionRemoteRequest,
  MotionRenderDoneEvent,
  RemoteTransfer,
} from '@shared/motion-remote'
import { motionFormatExt, normalizeMotionFormat } from '../video/motion-render-args'
import { createWriteStream } from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { loadOrCreateIdentity, type PeerIdentity } from './identity'
import {
  acceptIncomingRequest,
  declineAllIncoming,
  declineIncomingRequest,
  listIncomingRequests,
  peerServerError,
  startPeerServer,
} from './peer-server'
import {
  cancelPairing,
  forgetPeer,
  initPeerClient,
  knownPeers,
  notePeerAddress,
  outgoingState,
  peerDeleteMedia,
  peerGrants,
  peerMediaList,
  peerMediaUsage,
  peerRequest,
  reconnectPeers,
  resendPeerSessions,
  runningOnPeers,
  startPairing,
} from './peer-client'
import { seenPeers, setDiscoverySelf, startAdvertising, startBrowsing, stopAdvertising, stopBrowsing } from './discovery'
import { indexRemoteIds, peerForAsset, rememberRemoteId } from './remote-index'
import { fetchRemoteAsset, isRemoteAsset, remoteMotionProps } from './remote-assets'
import { sanitizePeerName } from './pairing'
import { cleanControlSend } from './send-options'
import { watchWake } from './peer-wake'

/**
 * Orbit ↔ Orbit, wired into the main process: identity, the mutual-TLS server, the
 * connections to the paired desktops, discovery, and the IPCs of the renderer.
 *
 * Also the remote branch of the piece IPCs (`motion:open`, `design:readBoard`…):
 * main.ts asks here first, and only a namespaced session or an id that came from a
 * peer goes over the network — everything else stays exactly as it was.
 */

const DISCOVERABLE_KEY = 'peers/discoverable'

let identity: PeerIdentity | null = null
let listenPort = PEER_PORT
let discoverable = false
let browsingRefs = 0
let browseTimer: ReturnType<typeof setInterval> | null = null
let snapshotTimer: ReturnType<typeof setTimeout> | null = null

function selfName(): string {
  const host = os.hostname().replace(/\.local$/i, '')
  const profile = !app.isPackaged ? process.env.ORBIT_DEV_PROFILE : undefined
  return sanitizePeerName(profile ? `${host} (${profile})` : host)
}

function send(event: PeersEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('peers:event', event)
  }
  // A canvas of the other machine changed: the open tab reloads through the same channel a local
  // change uses. Only for an id that machine owns — a peer cannot name one of ours.
  // Someone else on a canvas of that machine: shown here unless it is us coming back around.
  if (event.type === 'designPresence' && event.from !== identity?.peerId && peerForAsset(event.id) === event.peerId) {
    console.log(`[Presence] ${event.name || event.from} has ${event.files.length} artboard(s) of ${event.id} selected`)
    showDesignPresence({ id: event.id, from: event.from, name: event.name || event.peerId, files: event.files, element: event.element })
  }
  if (event.type === 'motionRenderDone' && peerForAsset(event.id) === event.peerId) {
    const wait = renderWaits.get(event.id)
    if (wait?.peerId === event.peerId) wait.settle({ id: event.id, ok: event.ok, response: event.response, error: event.error })
  }
  if (event.type === 'motion' && peerForAsset(event.id) === event.peerId) {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(MOTION_CHANGED_CHANNEL, { id: event.id })
    }
  }
  if (event.type === 'motionProgress' && peerForAsset(event.id) === event.peerId) {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(MOTION_PROGRESS_CHANNEL, { id: event.id, frame: event.frame, total: event.total })
    }
  }
  if (event.type === 'design' && peerForAsset(event.id) === event.peerId) {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(DESIGN_CHANGED_CHANNEL, { id: event.id, files: event.files })
    }
  }
}

function discoveredList(): DiscoveredPeer[] {
  if (!browsingRefs) return []
  const known = new Set(knownPeers().map((p) => p.peerId))
  return seenPeers().map((p) => ({ peerId: p.peerId, name: p.name, host: p.host, port: p.port, version: p.version, paired: known.has(p.peerId) }))
}

async function snapshot(): Promise<PeersSnapshot> {
  return {
    discoverable,
    selfName: selfName(),
    selfPeerId: identity?.peerId ?? '',
    selfAddress: { ip: getLocalIp(), port: listenPort },
    peers: knownPeers(),
    discovered: discoveredList(),
    incoming: listIncomingRequests(),
    outgoing: outgoingState(),
    running: runningOnPeers(),
    devices: await listGrantedDevices(),
    serverError: peerServerError(),
  }
}

function changed(): void {
  if (snapshotTimer) return
  snapshotTimer = setTimeout(async () => {
    snapshotTimer = null
    send({ type: 'snapshot', snapshot: await snapshot() })
  }, 120)
}

function applyDiscoverable(): void {
  if (!identity) return
  if (discoverable) {
    const me = identity
    startAdvertising(() => ({ peerId: me.peerId, name: selfName(), port: listenPort, version: app.getVersion() }))
  } else {
    stopAdvertising()
    declineAllIncoming()
  }
}

function onSeen(): void {
  for (const p of seenPeers()) notePeerAddress(p.peerId, p.host, p.port)
  changed()
}

export async function startPeers(): Promise<void> {
  try {
    identity = loadOrCreateIdentity(dataDir())
  } catch (err) {
    console.error('[Peers] could not create the identity:', err)
    return
  }
  discoverable = (await readJson<boolean>(DISCOVERABLE_KEY)) === true
  setDiscoverySelf(identity.peerId, onSeen)
  // ORBIT_PEER_PORT (dev only): a second instance on the same machine needs its own port.
  const devPort = !app.isPackaged ? Number(process.env.ORBIT_PEER_PORT) : NaN
  const port = Number.isInteger(devPort) && devPort > 0 && devPort < 65536 ? devPort : PEER_PORT
  listenPort = port
  startPeerServer({ identity, port, selfName, isDiscoverable: () => discoverable, onChange: changed })
  await initPeerClient({ identity, selfName, hooks: { emit: send, changed } })
  watchWake(reconnectPeers)
  applyDiscoverable()
}

function remote(sessionId: unknown): { peerId: string; sessionId: string } {
  const parsed = typeof sessionId === 'string' ? parseRemoteSessionId(sessionId) : null
  if (!parsed) throw new Error('not_a_remote_session')
  return parsed
}

export function registerPeersIpc(): void {
  ipcMain.handle('peers:snapshot', () => snapshot())
  ipcMain.handle('peers:setDiscoverable', async (_e, value: boolean) => {
    discoverable = value === true
    await writeJson(DISCOVERABLE_KEY, discoverable)
    applyDiscoverable()
    changed()
  })
  ipcMain.handle('peers:browse', (_e, on: boolean) => {
    browsingRefs = Math.max(0, browsingRefs + (on ? 1 : -1))
    if (browsingRefs > 0) {
      startBrowsing()
      if (!browseTimer) browseTimer = setInterval(changed, 2000)
    } else {
      stopBrowsing()
      if (browseTimer) clearInterval(browseTimer)
      browseTimer = null
    }
    changed()
  })
  ipcMain.handle('peers:pair', (_e, host: string, port?: number) => {
    const h = typeof host === 'string' ? host.trim() : ''
    if (!h || h.length > 255 || /[\s/@]/.test(h)) throw new Error('invalid_address')
    const p = typeof port === 'number' && Number.isInteger(port) && port > 0 && port < 65536 ? port : PEER_PORT
    startPairing(h, p)
  })
  ipcMain.handle('peers:cancelPair', () => cancelPairing())
  ipcMain.handle('peers:accept', (_e, requestId: string, grants: unknown) => acceptIncomingRequest(String(requestId), normalizeGrants(grants)))
  ipcMain.handle('peers:decline', (_e, requestId: string) => declineIncomingRequest(String(requestId)))
  ipcMain.handle('peers:forget', (_e, peerId: string) => forgetPeer(String(peerId)))
  ipcMain.handle('peers:revokeDevice', async (_e, id: string) => {
    const ok = await revokeDevice(String(id))
    changed()
    return ok
  })
  ipcMain.handle('peers:reconnect', () => reconnectPeers())
  ipcMain.handle('peers:resend', (_e, peerId?: string) => resendPeerSessions(typeof peerId === 'string' ? peerId : undefined))

  ipcMain.handle('peers:messages', async (_e, sessionId: string, opts?: { limit?: number; offset?: number }) => {
    const r = remote(sessionId)
    const messages = await peerRequest<ChatMessage[]>(r.peerId, {
      type: 'messages:get',
      sessionId: r.sessionId,
      limit: Math.min(Math.max(opts?.limit ?? 60, 1), 100),
      offset: Math.max(opts?.offset ?? 0, 0),
    })
    return Array.isArray(messages) ? messages : []
  })
  ipcMain.handle('peers:sessionState', async (_e, sessionId: string) => {
    const r = remote(sessionId)
    return peerRequest(r.peerId, { type: 'session:state', sessionId: r.sessionId })
  })
  ipcMain.handle('peers:send', async (_e, sessionId: string, text: string, opts?: RemoteSendExtras) => {
    const r = remote(sessionId)
    const grants = peerGrants(r.peerId)
    if (!grants.control && !grants.send) throw new Error('forbidden')
    // Folders, model, modes, attachments… belong to a peer with full control; the other
    // machine runs the same cleaning again before honoring any of it.
    const base = { type: 'messages:send' as const, sessionId: r.sessionId, text: String(text ?? '') }
    if (!grants.control) return peerRequest(r.peerId, base)
    const clean = cleanControlSend({ ...base, ...(opts ?? {}) })
    if (!clean) throw new Error('invalid')
    return peerRequest(r.peerId, { ...clean })
  })
  ipcMain.handle('peers:abort', async (_e, sessionId: string) => {
    const r = remote(sessionId)
    const grants = peerGrants(r.peerId)
    if (!grants.control && !grants.send) throw new Error('forbidden')
    return peerRequest(r.peerId, { type: 'chat:abort', sessionId: r.sessionId })
  })

  /**
   * The full companion surface, for a peer with `control` — the renderer uses it
   * for folders and the session CRUD exactly like the phone does. The remote
   * machine is the one enforcing the grants; `fs:*` keeps its own IPC below.
   */
  ipcMain.handle('peers:request', async (_e, peerId: string, payload: unknown) => {
    if (!isPeerId(peerId)) throw new Error('invalid_peer')
    const req = payload as { type?: unknown } | null
    if (!req || typeof req.type !== 'string' || !req.type) throw new Error('invalid_request')
    if (req.type === 'fs:tree' || req.type === 'fs:read') throw new Error('forbidden')
    return peerRequest(peerId, req as { type: string; [key: string]: unknown })
  })

  ipcMain.handle('peers:media', async (_e, peerId: string) => {
    if (!isPeerId(peerId)) throw new Error('invalid_peer')
    return peerMediaList(peerId) satisfies Promise<MediaEntry[]>
  })
  ipcMain.handle('peers:mediaUsage', async (_e, peerId: string) => {
    if (!isPeerId(peerId)) throw new Error('invalid_peer')
    return peerMediaUsage(peerId) satisfies Promise<MediaUsage>
  })
  ipcMain.handle('peers:deleteMedia', async (_e, peerId: string, id: string) => {
    if (!isPeerId(peerId)) throw new Error('invalid_peer')
    if (!peerGrants(peerId).control) throw new Error('forbidden')
    return peerDeleteMedia(peerId, String(id))
  })
  ipcMain.handle('peers:fsTree', async (_e, sessionId: string, root?: number, rel?: string) => {
    const r = remote(sessionId)
    if (!peerGrants(r.peerId).files) throw new Error('forbidden')
    return peerRequest<RemoteFileTree>(r.peerId, { type: 'fs:tree', sessionId: r.sessionId, root: root ?? 0, path: rel ?? '' })
  })
  ipcMain.handle('peers:fsRead', async (_e, sessionId: string, root: number, rel: string) => {
    const r = remote(sessionId)
    if (!peerGrants(r.peerId).files) throw new Error('forbidden')
    return peerRequest<RemoteFileContent>(r.peerId, { type: 'fs:read', sessionId: r.sessionId, root, path: rel })
  })
}

// ─── Remote branch of the piece IPCs (main.ts) ──────────────────────────────

/** The peer behind a piece ref: a namespaced session, or an id that came from a peer. */
function peerOfRef(ref: { id?: string; sessionId?: string }): { peerId: string; namespaced?: string; remoteSession?: string } | null {
  const parsed = parseRemoteSessionId(ref.sessionId)
  if (parsed) return { peerId: parsed.peerId, namespaced: ref.sessionId, remoteSession: parsed.sessionId }
  if (ref.id && isRemoteAsset(ref.id)) {
    const peerId = peerForAsset(ref.id)
    if (peerId) return { peerId }
  }
  return null
}

async function resolveRemote(kind: RemotePieceKind, ref: RemotePieceRef & { sessionId?: string }) {
  const owner = peerOfRef(ref)
  if (!owner) return null
  const resolved = await peerRequest<RemotePieceResolved | null>(owner.peerId, {
    type: 'piece:resolve',
    kind,
    ref: { id: ref.id, path: ref.path, name: ref.name, sessionId: owner.remoteSession },
  }).catch(() => null)
  if (resolved?.id) rememberRemoteId(resolved.id, owner.peerId)
  return { owner, resolved }
}

/** `motion:open` / `design:open` / `slides:open` for a peer's piece; `null` = not remote. */
export async function openRemotePiece(kind: RemotePieceKind, ref: RemotePieceRef & { sessionId?: string }): Promise<boolean | null> {
  const r = await resolveRemote(kind, ref)
  if (!r) return null
  const { owner, resolved } = r
  if (!resolved) return false
  const sessionId = owner.namespaced
  if (kind === 'motion') panelMotionPreview({ id: resolved.id, entry: resolved.entry ?? 'index.html', title: resolved.title, sessionId })
  else if (kind === 'design') panelDesignPreview({ id: resolved.id, title: resolved.title, sessionId })
  else panelSlidesPreview({ id: resolved.id, entry: resolved.entry ?? 'index.html', title: resolved.title, sessionId })
  return true
}

/** `slides:resolve` for a peer's deck; `undefined` = not remote. */
export async function resolveRemoteSlides(ref: RemotePieceRef & { sessionId?: string }): Promise<{ id: string; entry: string } | null | undefined> {
  const r = await resolveRemote('slides', ref)
  if (!r) return undefined
  return r.resolved ? { id: r.resolved.id, entry: r.resolved.entry ?? 'index.html' } : null
}

export function isRemotePiece(id: unknown): boolean {
  return typeof id === 'string' && isRemoteAsset(id)
}

export async function remoteMotionPropsIpc(id: string) {
  return (await remoteMotionProps(id)) ?? { exists: false, schema: {}, errors: [] }
}

/** `motion:bundles` of a peer's chat; `null` = not remote. */
export async function remoteMotionBundles(sessionId: unknown): Promise<unknown[] | null> {
  const parsed = typeof sessionId === 'string' ? parseRemoteSessionId(sessionId) : null
  if (!parsed) return null
  const bundles = await peerRequest<unknown[]>(parsed.peerId, { type: 'piece:bundles', sessionId: parsed.sessionId }).catch(() => [])
  indexRemoteIds(parsed.peerId, bundles)
  return Array.isArray(bundles) ? bundles : []
}

/**
 * An edit of a canvas that belongs to a paired desktop: the owner writes it (design-requests.ts)
 * and tells us what changed, which reloads the open tab. Needs the `control` grant, which the
 * owner enforces as well.
 */
export async function remoteDesignWrite<T = null>(id: string, request: DesignRequest): Promise<T> {
  const peerId = peerForAsset(id)
  if (!peerId) throw new Error('not_found')
  if (!peerGrants(peerId).control) throw new Error('This canvas belongs to another computer, which did not allow editing from here.')
  return peerRequest<T>(peerId, request)
}

/** `motion:layers` of a peer's composition: measured THERE, where its folder is. */
export async function remoteMotionLayers(id: string): Promise<unknown> {
  const peerId = peerForAsset(id)
  if (!peerId) throw new Error('not_found')
  return peerRequest(peerId, { type: 'piece:layers', id } satisfies MotionRemoteRequest)
}

/** Streams a transfer of the owner to a file here, through the pinned connection. */
async function downloadTransfer(peerId: string, transfer: RemoteTransfer, dest: string): Promise<void> {
  rememberRemoteId(transfer.token, peerId)
  const res = await fetchRemoteAsset('transfer', transfer.token, '')
  if (!res || res.status !== 200 || !res.body) throw new Error('download_failed')
  const part = `${dest}.part`
  try {
    await pipeline(Readable.fromWeb(res.body as unknown as import('node:stream/web').ReadableStream), createWriteStream(part))
    await fsp.rename(part, dest)
  } catch (err) {
    await fsp.rm(part, { force: true }).catch(() => {})
    throw err
  }
}

/** The name the save dialog proposes for the video of a peer's composition: its title and the format's extension. */
export async function remoteMotionOutputName(id: string, format?: string): Promise<string | null> {
  const resolved = await resolveRemote('motion', { id })
  if (!resolved?.resolved) return null
  const base = (resolved.resolved.title ?? '').replace(/[\\/:*?"<>|]/g, '-').trim() || 'render'
  return `${base}${motionFormatExt(normalizeMotionFormat(format, false))}`
}

/** The renders a paired desktop is running for us, waiting for their render-done event. */
const renderWaits = new Map<string, { peerId: string; settle: (done: MotionRenderDoneEvent) => void; fail: (err: Error) => void; timer: ReturnType<typeof setInterval> }>()
const RENDER_MAX_WAIT_MS = 6 * 60 * 60 * 1000

function awaitRenderDone(peerId: string, id: string): Promise<MotionRenderDoneEvent> {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now()
    let offlineChecks = 0
    const finish = () => {
      clearInterval(entry.timer)
      renderWaits.delete(id)
    }
    const entry = {
      peerId,
      settle: (done: MotionRenderDoneEvent) => {
        finish()
        resolve(done)
      },
      fail: (err: Error) => {
        finish()
        reject(err)
      },
      // The owner cannot tell us it died: watch that it stays reachable while a render runs.
      timer: setInterval(() => {
        offlineChecks = knownPeers().find((p) => p.peerId === peerId)?.online ? 0 : offlineChecks + 1
        if (offlineChecks >= 3) entry.fail(new Error('The other computer went offline while rendering.'))
        else if (Date.now() - startedAt > RENDER_MAX_WAIT_MS) entry.fail(new Error('The render took too long.'))
      }, 10_000),
    }
    renderWaits.set(id, entry)
  })
}

function cancelRenderWait(id: string): void {
  const entry = renderWaits.get(id)
  if (entry) {
    clearInterval(entry.timer)
    renderWaits.delete(id)
  }
}

/**
 * The render of a peer's composition: it runs THERE (its files, its encoder), reports its progress
 * through `motion:progress`, and the video — and the WAV, when asked — comes here to `saveAs`.
 */
export async function remoteMotionRender(
  id: string,
  options: MotionRemoteRenderOptions,
  saveAs: string,
): Promise<{ id: string; path: string; width: number; height: number; fps: number; duration: number; frames: number; audioPath?: string }> {
  const peerId = peerForAsset(id)
  if (!peerId) throw new Error('not_found')
  if (!peerGrants(peerId).control) throw new Error('This composition belongs to another computer, which did not allow rendering from here.')
  // Listen before asking: the owner may finish (or fail) before the answer to the request arrives.
  const ended = awaitRenderDone(peerId, id)
  try {
    await peerRequest<MotionRemoteRenderStarted>(peerId, { type: 'piece:render', id, options } satisfies MotionRemoteRequest)
  } catch (err) {
    cancelRenderWait(id)
    ended.catch(() => {})
    throw new Error(err instanceof Error && err.message === 'already_rendering' ? 'This composition is already being rendered on the other computer.' : err instanceof Error ? err.message : String(err))
  }
  const done = await ended
  if (!done.ok || !done.response) throw new Error(done.error || 'The render failed on the other computer.')
  const out = done.response
  await fsp.mkdir(path.dirname(saveAs), { recursive: true })
  await downloadTransfer(peerId, out.video, saveAs)
  let audioPath: string | undefined
  if (out.audio) {
    audioPath = path.join(path.dirname(saveAs), `${path.basename(saveAs, path.extname(saveAs))}.wav`)
    await downloadTransfer(peerId, out.audio, audioPath)
  }
  return { id, path: saveAs, width: out.width, height: out.height, fps: out.fps, duration: out.duration, frames: out.frames, ...(audioPath ? { audioPath } : {}) }
}

/** "Save project" of a peer's composition: the zip is built THERE and brought here to `saveAs`. */
export async function remoteMotionExport(id: string, saveAs: string): Promise<{ files: number }> {
  const peerId = peerForAsset(id)
  if (!peerId) throw new Error('not_found')
  if (!peerGrants(peerId).control) throw new Error('This composition belongs to another computer, which did not allow saving it from here.')
  const out = await peerRequest<MotionRemoteExportResponse>(peerId, { type: 'piece:export', id } satisfies MotionRemoteRequest)
  await downloadTransfer(peerId, out.zip, saveAs)
  return { files: out.files }
}

/**
 * Tells the others which artboards of a canvas this computer has selected (none = it left).
 *
 * A canvas of ours goes to every paired desktop; a canvas of a paired desktop goes to its owner, who
 * shows it and tells the rest. Presence is best effort: a peer that cannot receive it (no `control`,
 * offline) simply does not, and it never blocks editing.
 */
export async function announceDesignPresence(id: string, files: string[], ownedHere: boolean, element?: PresenceElement): Promise<void> {
  const from = identity?.peerId
  if (!from) return
  const presence = { id, from, name: selfName(), files, ...(element ? { element } : {}) }
  // One line per CHANGE of selection (the heartbeat repeats it every 10 s and would drown the log).
  const key = files.join('|')
  const changed = lastAnnounced.get(id) !== key
  lastAnnounced.set(id, key)
  if (ownedHere) {
    if (changed) console.log(`[Presence] announcing ${files.length} artboard(s) of my canvas ${id} to the paired desktops`)
    forwardDesignPresence(presence)
    return
  }
  const peerId = peerForAsset(id)
  if (!peerId) {
    if (changed) console.log(`[Presence] not announced: ${id} is not known to belong to a paired desktop`)
    return
  }
  if (!peerGrants(peerId).control) {
    if (changed) console.log('[Presence] not announced: this pairing has no control grant')
    return
  }
  try {
    await peerRequest(peerId, { type: 'design:presence', ...presence } satisfies DesignRequest)
    if (changed) console.log(`[Presence] announced ${files.length} artboard(s) of ${id} to its owner`)
  } catch (err) {
    // The owner answers "unknown_request" when it still runs a build without presence.
    if (changed) console.warn(`[Presence] the owner refused the announcement: ${(err as Error).message}`)
  }
}

/** The last selection announced per canvas, to log only when it changes. */
const lastAnnounced = new Map<string, string>()

export async function remoteDesignBoard(id: string, file: string): Promise<string> {
  const peerId = peerForAsset(id)
  if (!peerId) throw new Error('not_found')
  return peerRequest<string>(peerId, { type: 'design:board', id, file })
}

/** `document:source` / `document:info` of a peer's document; `null` when it is not one. */
export async function remoteDocument(kind: 'source' | 'info', id: string): Promise<unknown> {
  const peerId = peerForAsset(id)
  if (!peerId) return null
  return peerRequest(peerId, { type: kind === 'source' ? 'document:source' : 'document:info', id }).catch(() => null)
}

export async function remoteArtifactRead(id: string): Promise<string | null> {
  const peerId = peerForAsset(id)
  if (!peerId) return null
  return peerRequest<string | null>(peerId, { type: 'artifact:read', id }).catch(() => null)
}
