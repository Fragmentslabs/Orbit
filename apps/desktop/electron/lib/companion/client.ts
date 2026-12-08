import type WebSocket from 'ws'
import type { PeerGrants } from '@shared/peers'

/** A socket connected to the companion server: a phone, or another desktop over the peer server. */
export interface ConnectedClient {
  ws: WebSocket
  authenticated: boolean
  deviceName: string
  connectedAt: number
  /** Hostname/IP the client used to connect — base of the rewritten media
   *  URLs (the phone only reaches the desktop through the IP it used itself). */
  mediaHost: string
  /**
   * 'phone': the companion app over the plain server (full API, as always).
   * 'desktop': another Orbit over the mutual-TLS peer server — allowlisted
   * requests only (peers/permissions.ts), raw orbit-* addresses (its own main
   * proxies them), and none of the phone's settings broadcasts.
   */
  kind: 'phone' | 'desktop'
  /** Desktop only: what the person here granted it. */
  grants?: PeerGrants
  /** Handle of the paired device (hash of its token) — revoke closes its sockets. */
  deviceId?: string
}
