/**
 * WebSocket server for Orbit Companion.
 *
 * It runs inside the Electron main process, exposing a secure API
 * over WebSocket so the mobile app can control the desktop over the local network.
 *
 * Security:
 * - Pairing PIN (6 digits) generated randomly at startup
 * - Authentication required before any operation
 * - Rate limiting on the PIN (5 attempts per minute)
 * - The API credentials (auth.json) are NEVER transmitted to the companion
 */

import { WebSocketServer, WebSocket } from 'ws'
import type { IncomingMessage, Server } from 'http'
import { createServer } from 'http'
import { app, BrowserWindow } from 'electron'
import crypto from 'node:crypto'
import os from 'node:os'
import type {
  CompanionRequest,
  CompanionEvent,
  WsMessage,
  AuthOkResponse,
  AuthErrorResponse,
  SessionModeOverrides,
  SessionModeChangeEvent,
  SessionToolsOverrides,
  SessionToolsChangeEvent,
  SessionPrefsSnapshot,
  SessionPrefsChangeEvent,
  ReasoningPrefsMap,
  ReasoningPrefsChangeEvent,
  RotationChangeEvent,
  SourcesChangedEvent,
  FragmentsChangedEvent,
  FragmentsPermissionAskEvent,
  WorkerConfigSnapshot,
  WorkerConfigChangeEvent,
  AppPreferences,
  AppPreferencesChangeEvent,
  MessageQueueSnapshot,
  MessageQueueChangeEvent,
} from '@shared/companion'
import type { ChatEvent, ChatMessage, RotationConfig } from '@shared/chat'
import type { RoutineEvent } from '@shared/routines'
import type { PipelineEvent } from '@shared/pipeline'
import type { LiveState } from '@shared/live'
import { startCompanionLive } from './companion-live'
import { readJson, writeJson } from './storage'
import type { MemoryEvent } from '@shared/memory'
import { setGlobalMode } from './permission/global-mode'
import { handleDesktopOnlyRequest, sanitizeDesktopSend } from './peers/desktop-requests'
import type { ConnectedClient } from './companion/client'
import type { CompanionDeps } from './companion/handlers/types'
import { mediaBaseUrl, rewriteMediaPart, rewriteMessage, rewriteMessages } from './companion/media-urls'
import { runningSessionIds } from './companion/running'
import { handleDomainRequest } from './companion/handlers'
import { send, sendResponse, wrap } from './companion/wire'
import { fragmentEvents } from './fragments/fragment-store'
import type { FragmentCapability } from '@shared/fragments'
import { hasUnresolvedPiece, resolvePart, resolvePieceIds } from './companion-pieces'
import {
  startCompanionHttpServer,
  stopCompanionHttpServer,
  isCompanionHttpRunning,
  HTTP_PORT as COMPANION_HTTP_PORT,
  } from './companion-http'
import { tNow } from './i18n'
import { onDocumentsChanged } from './session-documents'
import { normalizeGrants, type GrantedDevice, type PeerGrants } from '@shared/peers'
import { normalizeFingerprint } from './peers/pairing'
import { desktopMayRequest, isDesktopOnlyRequest } from './peers/permissions'
import { receivesMemoryEvents, receivesNotifications, receivesSyncEvents, receivesWorkEvents } from './client-capabilities'


const PORT = 3847
const PIN_LENGTH = 6
const MAX_PIN_ATTEMPTS = 5
const PIN_WINDOW_MS = 60_000 // 1 minute
const PIN_TTL_MS = 300_000 // PIN valid for 5 minutes


let server: Server | null = null
let wss: WebSocketServer | null = null
let wsBindError: string | null = null // bind error (e.g. port taken by another Orbit instance)
let currentPin: string = ''
let pinCreatedAt: number = 0
const pinAttempts = new Map<string, number[]>() // ip → timestamps

// ─── Paired devices (persistent tokens) ─────────────────────────────
// The PIN expires in 5 min, so it only serves the FIRST pairing.
// On authenticating with the PIN, the desktop issues a persistent token that the app
// stores and uses on the next connections — that is what makes the connection survive
// app restarts without asking for the PIN again.

const DEVICES_KEY = 'companion/devices'

interface PairedDevice {
  token: string
  deviceName: string
  pairedAt: number
  lastSeenAt: number
  /** Absent in records from before desktop peers — those are phones. */
  kind?: 'phone' | 'desktop'
  /** Desktop only. */
  peerId?: string
  /** Desktop only: fingerprint of its client certificate. The token alone is not
   *  enough — the connection must come with this same certificate. */
  fingerprint?: string
  grants?: PeerGrants
}

let pairedDevices: PairedDevice[] | null = null

async function loadDevices(): Promise<PairedDevice[]> {
  if (!pairedDevices) {
    const stored = (await readJson<PairedDevice[]>(DEVICES_KEY)) ?? []
    pairedDevices = stored.map((d) => ({ ...d, kind: d.kind ?? 'phone' }))
  }
  return pairedDevices
}

function deviceIdOf(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex').slice(0, 16)
}

function tokenMatches(a: string, b: string): boolean {
  // Constant-time comparison (tokens have a fixed size of 64 hex chars)
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

async function registerDevice(deviceName: string): Promise<string> {
  const devices = await loadDevices()
  const token = crypto.randomBytes(32).toString('hex')
  devices.push({ token, deviceName, pairedAt: Date.now(), lastSeenAt: Date.now(), kind: 'phone' })
  await writeJson(DEVICES_KEY, devices)
  return token
}

/**
 * A desktop accepted on the pairing card. A new pairing of the same peer replaces
 * the old record (and closes its sockets): the person just chose the grants again.
 */
export async function registerDesktopDevice(input: {
  deviceName: string
  peerId: string
  fingerprint: string
  grants: PeerGrants
}): Promise<string> {
  const devices = await loadDevices()
  for (const old of devices.filter((d) => d.kind === 'desktop' && d.peerId === input.peerId)) {
    closeDeviceSockets(deviceIdOf(old.token))
  }
  const kept = devices.filter((d) => !(d.kind === 'desktop' && d.peerId === input.peerId))
  const token = crypto.randomBytes(32).toString('hex')
  kept.push({
    token,
    deviceName: input.deviceName,
    pairedAt: Date.now(),
    lastSeenAt: Date.now(),
    kind: 'desktop',
    peerId: input.peerId,
    fingerprint: input.fingerprint,
    grants: normalizeGrants(input.grants),
  })
  pairedDevices = kept
  await writeJson(DEVICES_KEY, kept)
  return token
}

/**
 * The desktop device for this token, only when the connection presented the same
 * client certificate it paired with. A copied token on another machine is refused.
 */
export async function validateDesktopToken(
  token: string,
  fingerprint: string | null,
  options: { touch?: boolean } = {},
): Promise<{ deviceId: string; deviceName: string; grants: PeerGrants; peerId: string } | null> {
  if (!token || !fingerprint) return null
  const devices = await loadDevices()
  const device = devices.find((d) => d.kind === 'desktop' && tokenMatches(d.token, token))
  if (!device || !device.fingerprint || !device.peerId) return null
  if (normalizeFingerprint(device.fingerprint) !== normalizeFingerprint(fingerprint)) return null
  if (options.touch !== false) {
    device.lastSeenAt = Date.now()
    void writeJson(DEVICES_KEY, devices)
  }
  return { deviceId: deviceIdOf(device.token), deviceName: device.deviceName, grants: normalizeGrants(device.grants), peerId: device.peerId }
}

/** Devices that can see this machine, without their tokens (for the modal). */
export async function listGrantedDevices(): Promise<GrantedDevice[]> {
  const devices = await loadDevices()
  const connected = new Set([...clients].filter((c) => c.authenticated && c.deviceId).map((c) => c.deviceId))
  return devices.map((d) => {
    const id = deviceIdOf(d.token)
    return {
      id,
      deviceName: d.deviceName,
      kind: d.kind ?? 'phone',
      ...(d.kind === 'desktop' ? { grants: normalizeGrants(d.grants) } : {}),
      pairedAt: d.pairedAt,
      lastSeenAt: d.lastSeenAt,
      connected: connected.has(id),
    }
  })
}

/** Revoke: the token stops working now and the open sockets of the device close. */
export async function revokeDevice(id: string): Promise<boolean> {
  const devices = await loadDevices()
  const kept = devices.filter((d) => deviceIdOf(d.token) !== id)
  if (kept.length === devices.length) return false
  pairedDevices = kept
  await writeJson(DEVICES_KEY, kept)
  closeDeviceSockets(id)
  return true
}

function closeDeviceSockets(deviceId: string): void {
  for (const client of [...clients]) {
    if (client.deviceId === deviceId) {
      try {
        client.ws.close(4001, 'revoked')
      } catch {
        /* already closing */
      }
      clients.delete(client)
    }
  }
}

/**
 * Token of a PHONE. A desktop token is refused here on purpose: the plain server
 * (and its HTTP API) is the phone's full API, and a desktop that someone granted
 * "view only" must not get it by connecting to the other port.
 */
export async function validateDeviceToken(token: string): Promise<boolean> {
  return (await phoneDeviceId(token)) !== null
}

async function phoneDeviceId(token: string): Promise<string | null> {
  if (!token) return null
  const devices = await loadDevices()
  const device = devices.find((d) => (d.kind ?? 'phone') === 'phone' && tokenMatches(d.token, token))
  if (!device) return null
  device.lastSeenAt = Date.now()
  void writeJson(DEVICES_KEY, devices)
  return deviceIdOf(device.token)
}
// Pairing mode: active while the "Connect App" modal is open on the
// desktop. While active, the current PIN is exposed by the public discovery
// endpoint (/api/ping), letting the app connect with a tap when it finds
// the desktop on the network — the same exposure that already exists visually in the modal.
let pairingModeActive = false
const clients = new Set<ConnectedClient>()

// ─── PIN Management ──────────────────────────────────────────────────────────

function generatePin(): string {
  const bytes = crypto.randomBytes(PIN_LENGTH)
  let pin = ''
  for (let i = 0; i < PIN_LENGTH; i++) {
    pin += (bytes[i] % 10).toString()
  }
  return pin
}

function regeneratePin(): string {
  currentPin = generatePin()
  pinCreatedAt = Date.now()
  return currentPin
}

function validatePin(pin: string, clientIp: string): boolean {
  // Rate limiting
  const now = Date.now()
  const attempts = pinAttempts.get(clientIp) ?? []
  const recentAttempts = attempts.filter(t => now - t < PIN_WINDOW_MS)
  if (recentAttempts.length >= MAX_PIN_ATTEMPTS) return false

  recentAttempts.push(now)
  pinAttempts.set(clientIp, recentAttempts)

  return pin === currentPin && (now - pinCreatedAt) < PIN_TTL_MS
}

/**
 * Current PIN — regenerated automatically on expiry, so the UI
 * ("Connect App" modal) never shows a PIN that validatePin would reject.
 */
export function getCurrentPin(): string {
  if (!currentPin || Date.now() - pinCreatedAt >= PIN_TTL_MS) regeneratePin()
  return currentPin
}

/** Turns pairing mode on/off (see the comment above `pairingModeActive`). */
export function setPairingMode(active: boolean): void {
  pairingModeActive = active
}

/** Current PIN, only if pairing mode is active — used in /api/ping. */
export function getPairingPin(): string | null {
  if (!pairingModeActive) return null
  return getCurrentPin()
}

// ─── Network Discovery ───────────────────────────────────────────────────────

// Names of common virtual/tunnel adapters (VPN, WSL, virtual machines) that
// are not the real local network — advertising that IP does not help the app find
// the desktop, the phone cannot reach it.
const VIRTUAL_IFACE_NAME = /virtualbox|vmware|hyper-v|vethernet|docker|wsl|tailscale|zerotier|utun|tun\d|tap\d/i

function isPrivateIPv4(address: string): boolean {
  const parts = address.split('.').map(Number)
  if (parts.length !== 4 || parts.some(Number.isNaN)) return false
  const [a, b] = parts
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

export function getLocalIp(): string {
  const interfaces = os.networkInterfaces()
  const candidates: { name: string; address: string }[] = []
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] ?? []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        candidates.push({ name, address: iface.address })
      }
    }
  }

  // Preference: an interface with a "normal" name (Wi-Fi/Ethernet) and a private
  // network IP — that is the one the phone on the same network can reach.
  const real = candidates.find((c) => !VIRTUAL_IFACE_NAME.test(c.name) && isPrivateIPv4(c.address))
  if (real) return real.address

  // Without that combination: any private network IP serves as a fallback.
  const anyPrivate = candidates.find((c) => isPrivateIPv4(c.address))
  if (anyPrivate) return anyPrivate.address

  // Last resort: the old behavior (first non-internal interface).
  return candidates[0]?.address ?? '127.0.0.1'
}

// ─── Message Helpers ─────────────────────────────────────────────────────────

/** Notifies both the authenticated companions and the desktop windows
 *  (the same 'chat:event' channel the renderer already listens to) — it keeps both
 *  sides in sync when a session/folder changes by either of them. */
/**
 * Propagates a session/folder change to every window and to the companions.
 * Exported because the maintenance tools (tools/sessions.ts) mutate
 * sessions through the main and need the renderer to follow.
 */
export function broadcastSessionEvent(event: ChatEvent) {
  forwardChatEvent(event)
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('chat:event', event)
    }
  }
}


// ─── Request Handlers ────────────────────────────────────────────────────────

/** What the domain handlers need from this file's live state (the client list, the caches the renderer pushes). */
const domainDeps: CompanionDeps = {
  broadcastSessionEvent,
  forwardChatEvent,
  messageQueue: () => messageQueueCache,
  appPreferences: () => appPreferences,
}

async function handleRequest(client: ConnectedClient, requestId: string, req: CompanionRequest) {
  const { ws } = client

  // Heartbeat — answers pong so the client can measure latency
  if ((req as { type: string }).type === 'ping') {
    send(ws, { type: 'pong' } as unknown as CompanionEvent)
    return
  }

  // Desktops authenticate in the peer server's handshake (certificate + token)
  // before being attached; nothing here can change who they are or what they may do.
  if (client.kind === 'desktop') {
    const type = (req as { type: string }).type
    if (!desktopMayRequest(type, client.grants ?? normalizeGrants(null))) {
      sendResponse(ws, requestId, false, undefined, 'forbidden')
      return
    }
    if (isDesktopOnlyRequest(type)) {
      try {
        const data = await handleDesktopOnlyRequest(req as unknown as { type: string; [key: string]: unknown })
        sendResponse(ws, requestId, true, data)
      } catch (err) {
        sendResponse(ws, requestId, false, undefined, (err as Error).message || 'error')
      }
      return
    }
    if (req.type === 'messages:send') {
      const clean = await sanitizeDesktopSend(req, client.grants)
      if (!clean) {
        sendResponse(ws, requestId, false, undefined, 'invalid')
        return
      }
      req = clean
    }
  } else if (isDesktopOnlyRequest((req as { type: string }).type)) {
    sendResponse(ws, requestId, false, undefined, 'unknown_request')
    return
  }

  // Auth is the only request allowed without authentication
  if (req.type === 'auth') {
    // 1st: persistent token from a previous pairing
    const reconnectedId = req.token ? await phoneDeviceId(req.token) : null
    if (reconnectedId) {
      client.authenticated = true
      client.deviceId = reconnectedId
      client.deviceName = req.deviceName ?? 'Companion'
      const resp: AuthOkResponse = {
        type: 'auth:ok',
        deviceName: client.deviceName,
        serverVersion: app.getVersion(),
        deviceToken: req.token,
      }
      send(ws, resp)
      console.log(`[Companion] Device reconnected via token: ${client.deviceName}`)
      return
    }

    // 2nd: PIN (first pairing) — issues a persistent token on success
    if (req.pin && validatePin(req.pin, getIp(ws))) {
      client.authenticated = true
      client.deviceName = req.deviceName ?? 'Companion'
      const deviceToken = await registerDevice(client.deviceName)
      client.deviceId = deviceIdOf(deviceToken)
      const resp: AuthOkResponse = {
        type: 'auth:ok',
        deviceName: client.deviceName,
        serverVersion: app.getVersion(),
        deviceToken,
      }
      send(ws, resp)
      console.log(`[Companion] Device paired: ${client.deviceName}`)
    } else {
      const resp: AuthErrorResponse = { type: 'auth:error', reason: 'invalid_pin' }
      send(ws, resp)
    }
    return
  }

  // Every other request requires authentication
  if (!client.authenticated) {
    sendResponse(ws, requestId, false, undefined, tNow('companion.server.notAuthenticated'))
    return
  }

  try {
    // Domains already moved out of this file answer first; the rest is still the switch below.
    if (await handleDomainRequest({ client, ws, requestId, req, deps: domainDeps })) return

    switch (req.type) {
      default:
        sendResponse(ws, requestId, false, undefined, 'Tipo de request desconhecido')
    }
  } catch (err) {
    sendResponse(ws, requestId, false, undefined, (err as Error).message)
  }
}

function getIp(ws: WebSocket): string {
  return (ws as unknown as { _socket?: { remoteAddress?: string } })._socket?.remoteAddress ?? 'unknown'
}

/** Hostname/IP the client used to connect (Host header of the WS handshake).
 *  Fallback: local IP — covers clients that omit the header. */
function clientHostFromReq(req: IncomingMessage): string {
  const host = req.headers.host
  if (host) {
    try {
      const hostname = new URL(`http://${host}`).hostname
      if (hostname) return hostname
    } catch {
      /* malformed host — uses the fallback */
    }
  }
  return getLocalIp()
}

// ─── Event Forwarding (Desktop → Companion) ──────────────────────────────────

/**
 * Hook on broadcastChatEvent: it relays every ChatEvent to
 * every authenticated companion.
 */
export function forwardChatEvent(event: ChatEvent): void {
  // The piece tools carry no id in their input or result: the main resolves it against the
  // registry (the phone cannot), which is async. Only events with such a part wait for it.
  const pending =
    event.type === 'message'
      ? hasUnresolvedPiece([event.message])
      : event.type === 'messages'
        ? hasUnresolvedPiece(event.messages)
        : event.type === 'part'
          ? hasUnresolvedPiece([{ parts: [event.part] } as ChatMessage])
          : false
  if (!pending) {
    sendChatEvent(event, event)
    return
  }
  const sessionId = (event as { sessionId: string }).sessionId
  void (async () => {
    let resolved: ChatEvent = event
    try {
      if (event.type === 'message') {
        resolved = { ...event, message: (await resolvePieceIds([event.message], sessionId))[0] }
      } else if (event.type === 'messages') {
        resolved = { ...event, messages: await resolvePieceIds(event.messages, sessionId) }
      } else if (event.type === 'part') {
        resolved = { ...event, part: await resolvePart(event.part, sessionId) }
      }
    } catch {
      // the card is a nicety: the raw event still goes out
    }
    sendChatEvent(event, resolved)
  })()
}

/** `raw` goes to a desktop peer untouched; the phones get `resolved` with its addresses signed. */
function sendChatEvent(raw: ChatEvent, resolved: ChatEvent): void {
  for (const client of clients) {
    if (!client.authenticated || client.ws.readyState !== WebSocket.OPEN) continue
    if (client.kind === 'desktop') {
      // Raw: the peer's main proxies orbit-* (see messages:get).
      client.ws.send(wrap({ type: 'chat:event', event: raw } as CompanionEvent))
      continue
    }
    const base = mediaBaseUrl(client)
    let out: ChatEvent = resolved
    if (resolved.type === 'message') {
      const rewritten = rewriteMessage(resolved.message, base)
      if (rewritten) out = { ...resolved, message: rewritten }
    } else if (resolved.type === 'messages') {
      const rewritten = rewriteMessages(resolved.messages, base)
      if (rewritten) out = { ...resolved, messages: rewritten }
    } else if (resolved.type === 'part') {
      const rewritten = rewriteMediaPart(resolved.part, base)
      if (rewritten) out = { ...resolved, part: rewritten }
    }
    client.ws.send(wrap({ type: 'chat:event', event: out } as CompanionEvent))
  }
}

/** Relays a RoutineEvent to every authenticated companion. */
export function forwardRoutineEvent(event: RoutineEvent): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesWorkEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'routines:event', event } as CompanionEvent))
  }
}

/** Memory changes, for the desktops that show the Memories page of this machine. */
export function forwardMemoryEvent(event: MemoryEvent): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesMemoryEvents(client)) continue
    if (client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'memory:event', event } as CompanionEvent))
  }
}

/** Browser/computer live view: a small state push; the phone pulls the frame over HTTP. */
function forwardLiveState(state: LiveState): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesWorkEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'live:event', state } as CompanionEvent))
  }
}

/** Relays a PipelineEvent to every authenticated companion. */
export function forwardPipelineEvent(event: PipelineEvent): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesWorkEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'pipeline:event', event } as CompanionEvent))
  }
}

/** Pushes the per-session model map (renderer → main) to every
 *  companion — it keeps the mobile on the SAME model per chat as the desktop. */
export function broadcastSessionModels(
  overrides: Record<string, { providerId: string; modelId: string }>,
): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'session:model-change', overrides } as unknown as CompanionEvent))
  }
}

/** Rotation state (list + choice per chat) pushed to the companions —
 *  without it the phone would open without the rotations created on the desktop. */
export function broadcastRotationConfig(config: RotationConfig): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'rotation:change', config } satisfies RotationChangeEvent))
  }
}

/** The set of sources changed (any scope): each phone refetches the list it has open.
 *  Debounced because adding one file notifies more than once. */
let sourcesTimer: ReturnType<typeof setTimeout> | null = null
export function broadcastSourcesChanged(): void {
  if (sourcesTimer) return
  sourcesTimer = setTimeout(() => {
    sourcesTimer = null
    for (const client of clients) {
      if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
      client.ws.send(wrap({ type: 'sources:changed' } satisfies SourcesChangedEvent))
    }
  }, 150)
}
onDocumentsChanged(broadcastSourcesChanged)

/** A fragment changed (written by the agent, renamed, pinned) or went away: each phone reads the list
 *  again, and the one that has it open reloads the page when the revision moved. */
export function broadcastFragmentsChanged(event: Omit<FragmentsChangedEvent, 'type'>): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'fragments:changed', ...event } satisfies FragmentsChangedEvent))
  }
}
fragmentEvents.on('updated', (event: { fragmentId: string; revision: number }) =>
  broadcastFragmentsChanged({ fragmentId: event.fragmentId, revision: event.revision }),
)
fragmentEvents.on('permission-ask', (event: { fragmentId: string; capability: FragmentCapability }) => {
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'fragments:permission-ask', ...event } satisfies FragmentsPermissionAskEvent))
  }
})
fragmentEvents.on('removed', (event: { fragmentId: string }) =>
  broadcastFragmentsChanged({ fragmentId: event.fragmentId, removed: true }),
)

/** Same idea as broadcastSessionModels, for the modes active per chat
 *  (research, browser, plan, subagents, orchestration, vision, simple and
 *  brain) — without this the phone opens every chat on its own defaults. */
export function broadcastSessionModes(overrides: SessionModeOverrides): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'session:mode-change', overrides } satisfies SessionModeChangeEvent))
  }
}

/** Tools per chat (sessionId → subset of MCP servers) pushed to the companions —
 *  it keeps the same selection open on the phone as on the desktop. */
export function broadcastSessionTools(overrides: SessionToolsOverrides): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'session:tools-change', overrides } satisfies SessionToolsChangeEvent))
  }
}

/** Per-chat thinking and autonomy (sessionId → preference) pushed to the
 *  companions — without it the phone would open every chat on the device defaults. */
export function broadcastSessionPrefs(prefs: SessionPrefsSnapshot): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'session:prefs-change', prefs } satisfies SessionPrefsChangeEvent))
  }
}

/** Last queue pushed by the renderer — the phone's 'queue:get' on connecting. */
let messageQueueCache: MessageQueueSnapshot = {}

/** Renderer message queue, pushed to the companions on every change. The
 *  attachments go without the content: the phone only shows that they exist, and a photo as
 *  a data URL would cross the network on every queue edit. */
export function broadcastMessageQueue(queues: MessageQueueSnapshot): void {
  const leve: MessageQueueSnapshot = {}
  for (const [sessionId, items] of Object.entries(queues)) {
    leve[sessionId] = items.map((m) =>
      m.files?.length ? { ...m, files: m.files.map((f) => ({ ...f, url: '' })) } : m,
    )
  }
  messageQueueCache = leve
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'queue:change', queues: leve } satisfies MessageQueueChangeEvent))
  }
}

/** Thinking per model (toggle + variant) pushed to the companions — without it
 *  the mobile opens every chat with its own default thinking. */
export function broadcastReasoningPrefs(prefs: ReasoningPrefsMap): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'reasoning:change', prefs } satisfies ReasoningPrefsChangeEvent))
  }
}

/** Configuration of the delegated modes (subagent/orchestration workers and
 *  vision) — global, not per chat. */
export function broadcastWorkerConfig(config: WorkerConfigSnapshot): void {
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(wrap({ type: 'worker-config:change', config } satisfies WorkerConfigChangeEvent))
  }
}

/** Snapshot of the app preferences, pushed by the renderer. The cache here
 *  serves the 'prefs:get' of whoever connects after the last change. */
let appPreferences: AppPreferences | null = null

export function getAppPreferences(): AppPreferences | null {
  return appPreferences
}

/** Preferences changed on the desktop → mirrors them on every companion. */
export function broadcastAppPreferences(prefs: AppPreferences): void {
  appPreferences = prefs
  // Turns in progress that follow the selector read from here on every tool.
  setGlobalMode(prefs.permissionMode)
  const payload = wrap({ type: 'prefs:change', prefs } satisfies AppPreferencesChangeEvent)
  for (const client of clients) {
    if (!client.authenticated || !receivesSyncEvents(client) || client.ws.readyState !== WebSocket.OPEN) continue
    client.ws.send(payload)
  }
}

/**
 * Notifies the companion about a pending permission/question.
 */
export function notifyCompanionAsk(
  sessionId: string,
  requestId: string,
  kind: 'permission' | 'question',
  title: string,
  questions?: unknown[],
): void {
  const notification: CompanionEvent = {
    type: 'notify:pending-ask',
    sessionId,
    requestId,
    kind,
    title,
    questions,
  }
  const payload = wrap(notification)
  for (const client of clients) {
    if (client.authenticated && receivesNotifications(client) && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(payload)
    }
  }
}

/**
 * Notifies the companion about a new assistant message.
 */
export function notifyCompanionMessage(
  sessionId: string,
  sessionTitle: string,
  messagePreview: string,
): void {
  const notification: CompanionEvent = {
    type: 'notify:new-message',
    sessionId,
    sessionTitle,
    messagePreview,
  }
  const payload = wrap(notification)
  for (const client of clients) {
    if (client.authenticated && receivesNotifications(client) && client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(payload)
    }
  }
}

// ─── Desktop peers ───────────────────────────────────────────────────────────

/**
 * A desktop that the peer server (peers/peer-server.ts) already authenticated —
 * mutual TLS with its paired certificate plus its token. From here on it is a
 * client like the phone, but every request goes through the desktop allowlist.
 */
export function attachDesktopClient(
  ws: WebSocket,
  info: { deviceId: string; deviceName: string; grants: PeerGrants; host: string },
): void {
  const client: ConnectedClient = {
    ws,
    authenticated: true,
    deviceName: info.deviceName,
    connectedAt: Date.now(),
    mediaHost: info.host,
    kind: 'desktop',
    grants: info.grants,
    deviceId: info.deviceId,
  }
  clients.add(client)
  ws.on('message', (data: Buffer) => {
    if (data.length > 2 * 1024 * 1024) return
    try {
      const msg = JSON.parse(data.toString()) as WsMessage
      if (msg.payload && typeof (msg.payload as { type?: unknown }).type === 'string' && typeof msg.id === 'string') {
        void handleRequest(client, msg.id, msg.payload as CompanionRequest)
      }
    } catch {
      /* not JSON — ignored */
    }
  })
  ws.on('close', () => clients.delete(client))
  ws.on('error', () => clients.delete(client))
}

/** Running sessions, for the peer status pushed to desktops. */
export function runningSessionIdsForPeers(): string[] {
  return [...runningSessionIds()]
}

// ─── Server Lifecycle ────────────────────────────────────────────────────────

export function startCompanionServer(): { port: number; ip: string; pin: string; httpPort: number } {
  if (wss) return { port: PORT, ip: getLocalIp(), pin: currentPin, httpPort: COMPANION_HTTP_PORT }

  server = createServer()
  wss = new WebSocketServer({ server })

  wsBindError = null

  // If the bind fails (e.g. port 3847 already taken by another Orbit instance),
  // it marks the error and takes the wss down — otherwise the UI would show a phantom
  // "active" server (wss !== null) that nobody can reach.
  server.on('error', (err: Error) => {
    console.error('[Companion] WS server error:', err)
    wsBindError = err.message
    try { wss?.close() } catch { /* ignore */ }
    try { server?.close() } catch { /* ignore */ }
    wss = null
    server = null
  })

  regeneratePin()

  // Starts the REST HTTP server along with the WS
  startCompanionHttpServer(validatePin, getPairingPin, validateDeviceToken)
  startCompanionLive(forwardLiveState)

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    const client: ConnectedClient = {
      ws,
      authenticated: false,
      deviceName: '',
      connectedAt: Date.now(),
      mediaHost: clientHostFromReq(req),
      kind: 'phone',
    }
    clients.add(client)

    console.log(`[Companion] New connection from ${getIp(ws)}`)

    ws.on('message', (data: Buffer) => {
      try {
        const msg = JSON.parse(data.toString()) as WsMessage
        if (msg.payload && typeof (msg.payload as { type?: unknown }).type === 'string') {
          void handleRequest(client, msg.id, msg.payload as CompanionRequest)
        }
      } catch (err) {
        console.error('[Companion] Invalid message:', err)
      }
    })

    ws.on('close', () => {
      clients.delete(client)
      console.log(`[Companion] Client disconnected: ${client.deviceName}`)
    })

    ws.on('error', (err: Error) => {
      console.error('[Companion] WebSocket error:', err)
      clients.delete(client)
    })
  })

  server.listen(PORT, '0.0.0.0')

  console.log(`[Companion] Server started on ${getLocalIp()}:${PORT}`)
  console.log(`[Companion] HTTP API on ${getLocalIp()}:${COMPANION_HTTP_PORT}`)
  console.log(`[Companion] Pairing PIN: ${currentPin}`)

  return { port: PORT, ip: getLocalIp(), pin: currentPin, httpPort: COMPANION_HTTP_PORT }
}

export function stopCompanionServer(): void {
  // Stop the HTTP server
  stopCompanionHttpServer()

  // Stop the WS server
  for (const client of clients) {
    client.ws.close()
  }
  clients.clear()
  wss?.close()
  server?.close()
  wss = null
  server = null
  wsBindError = null
}

export function getCompanionStatus() {
  return {
    running: wss !== null,
    port: PORT,
    httpPort: COMPANION_HTTP_PORT,
    httpRunning: isCompanionHttpRunning(),
    ip: getLocalIp(),
    pin: wss ? getCurrentPin() : currentPin,
    bindError: wsBindError,
    connectedClients: [...clients].filter(c => c.authenticated && c.kind === 'phone').map(c => ({
      deviceName: c.deviceName,
      connectedAt: c.connectedAt,
    })),
  }
}
