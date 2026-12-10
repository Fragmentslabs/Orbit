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
import { app } from 'electron'
import type {
  CompanionRequest,
  CompanionEvent,
  WsMessage,
  AuthOkResponse,
  AuthErrorResponse,
  } from '@shared/companion'
import { startCompanionLive } from './companion-live'
import { handleDesktopOnlyRequest, sanitizeDesktopSend } from './peers/desktop-requests'
import { companionCallHub, isCallRequest, type CallPeerIo } from './voice-call/transport'
import type { ConnectedClient } from './companion/client'
import type { CompanionDeps } from './companion/handlers/types'
import { runningSessionIds } from './companion/running'
import { handleDomainRequest } from './companion/handlers'
import { broadcastSessionEvent, forwardChatEvent, forwardLiveState, getAppPreferences, getMessageQueue } from './companion/broadcast'
import { clients } from './companion/clients'
import { deviceIdOf, phoneDeviceId, registerDevice, validateDeviceToken } from './companion/devices'
import { getLocalIp } from './companion/network'
import { send, sendResponse } from './companion/wire'
import { getCurrentPin, getPairingPin, peekPin, regeneratePin, setPairingMode, validatePin } from './companion/pin'
import {
  startCompanionHttpServer,
  stopCompanionHttpServer,
  isCompanionHttpRunning,
  HTTP_PORT as COMPANION_HTTP_PORT,
  } from './companion-http'
import { tNow } from './i18n'
import { normalizeGrants, type PeerGrants } from '@shared/peers'
import { desktopMayRequest, isDesktopOnlyRequest } from './peers/permissions'


const PORT = 3847


let server: Server | null = null
let wss: WebSocketServer | null = null
let wsBindError: string | null = null // bind error (e.g. port taken by another Orbit instance)


// ─── Message Helpers ─────────────────────────────────────────────────────────

// ─── Request Handlers ────────────────────────────────────────────────────────

/** What the domain handlers need from this file's live state (the client list, the caches the renderer pushes). */
const domainDeps: CompanionDeps = {
  broadcastSessionEvent,
  forwardChatEvent,
  messageQueue: getMessageQueue,
  appPreferences: getAppPreferences,
}

const callIos = new WeakMap<ConnectedClient, CallPeerIo>()

/** The socket's side of the streaming call, built once per client (frames arrive 25-50 times a second). */
function callIoOf(client: ConnectedClient): CallPeerIo {
  let io = callIos.get(client)
  if (!io) {
    io = {
      send: (event) => send(client.ws, event),
      respond: (requestId, ok, data, error) => sendResponse(client.ws, requestId, ok, data, error),
      bufferedAmount: () => client.ws.bufferedAmount,
    }
    callIos.set(client, io)
  }
  return io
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

  // Streaming voice call: audio frames, playback reports, interrupt, hangup (voice-call/transport).
  if (isCallRequest(req)) {
    void companionCallHub.handle(client, callIoOf(client), requestId, req)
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
  ws.on('close', () => {
    clients.delete(client)
    void companionCallHub.closePeer(client)
  })
  ws.on('error', () => {
    clients.delete(client)
    void companionCallHub.closePeer(client)
  })
}

/** Running sessions, for the peer status pushed to desktops. */
export function runningSessionIdsForPeers(): string[] {
  return [...runningSessionIds()]
}

// ─── Server Lifecycle ────────────────────────────────────────────────────────

export function startCompanionServer(): { port: number; ip: string; pin: string; httpPort: number } {
  if (wss) return { port: PORT, ip: getLocalIp(), pin: peekPin(), httpPort: COMPANION_HTTP_PORT }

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
      void companionCallHub.closePeer(client)
      console.log(`[Companion] Client disconnected: ${client.deviceName}`)
    })

    ws.on('error', (err: Error) => {
      console.error('[Companion] WebSocket error:', err)
      clients.delete(client)
      void companionCallHub.closePeer(client)
    })
  })

  server.listen(PORT, '0.0.0.0')

  console.log(`[Companion] Server started on ${getLocalIp()}:${PORT}`)
  console.log(`[Companion] HTTP API on ${getLocalIp()}:${COMPANION_HTTP_PORT}`)
  console.log(`[Companion] Pairing PIN: ${peekPin()}`)

  return { port: PORT, ip: getLocalIp(), pin: peekPin(), httpPort: COMPANION_HTTP_PORT }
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
    pin: wss ? getCurrentPin() : peekPin(),
    bindError: wsBindError,
    connectedClients: [...clients].filter(c => c.authenticated && c.kind === 'phone').map(c => ({
      deviceName: c.deviceName,
      connectedAt: c.connectedAt,
    })),
  }
}

export { getLocalIp }
export { getCurrentPin, getPairingPin, setPairingMode }
export { listGrantedDevices, registerDesktopDevice, revokeDevice, validateDesktopToken, validateDeviceToken } from './companion/devices'
export {
  forwardRoutineEvent,
  forwardMemoryEvent,
  forwardDesignChanged,
  forwardDesignPresence,
  forwardMotionChanged,
  forwardMotionProgress,
  forwardMotionRenderDone,
  forwardPipelineEvent,
  broadcastSessionModels,
  broadcastRotationConfig,
  broadcastSourcesChanged,
  broadcastFragmentsChanged,
  broadcastSessionModes,
  broadcastSessionTools,
  broadcastSessionPrefs,
  broadcastMessageQueue,
  broadcastUnread,
  broadcastReasoningPrefs,
  broadcastWorkerConfig,
  broadcastAppPreferences,
  notifyCompanionAsk,
  notifyCompanionMessage,
} from './companion/broadcast'
export { broadcastSessionEvent, forwardChatEvent, getAppPreferences }
