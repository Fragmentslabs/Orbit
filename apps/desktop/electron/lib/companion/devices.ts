import crypto from 'node:crypto'
import { readJson, writeJson } from '../storage'
import { clients } from './clients'
import { normalizeGrants, type GrantedDevice, type PeerGrants } from '@shared/peers'
import { normalizeFingerprint } from '../peers/pairing'

/** Paired devices: the persistent tokens a phone or another desktop gets after pairing, who may connect, and revoking them. */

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

export function deviceIdOf(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex').slice(0, 16)
}

function tokenMatches(a: string, b: string): boolean {
  // Constant-time comparison (tokens have a fixed size of 64 hex chars)
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b))
}

export async function registerDevice(deviceName: string): Promise<string> {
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

export async function phoneDeviceId(token: string): Promise<string | null> {
  if (!token) return null
  const devices = await loadDevices()
  const device = devices.find((d) => (d.kind ?? 'phone') === 'phone' && tokenMatches(d.token, token))
  if (!device) return null
  device.lastSeenAt = Date.now()
  void writeJson(DEVICES_KEY, devices)
  return deviceIdOf(device.token)
}
