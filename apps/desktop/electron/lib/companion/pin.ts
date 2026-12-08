import crypto from 'node:crypto'

/** The pairing PIN of the phone: generation, expiry, rate limiting and the pairing mode that exposes it. */

const PIN_LENGTH = 6
const MAX_PIN_ATTEMPTS = 5
const PIN_WINDOW_MS = 60_000 // 1 minute
const PIN_TTL_MS = 300_000 // PIN valid for 5 minutes

let currentPin: string = ''
let pinCreatedAt: number = 0
const pinAttempts = new Map<string, number[]>() // ip → timestamps

// Pairing mode: active while the "Connect App" modal is open on the
// desktop. While active, the current PIN is exposed by the public discovery
// endpoint (/api/ping), letting the app connect with a tap when it finds
// the desktop on the network — the same exposure that already exists visually in the modal.
let pairingModeActive = false

// ─── PIN Management ──────────────────────────────────────────────────────────

function generatePin(): string {
  const bytes = crypto.randomBytes(PIN_LENGTH)
  let pin = ''
  for (let i = 0; i < PIN_LENGTH; i++) {
    pin += (bytes[i] % 10).toString()
  }
  return pin
}

export function regeneratePin(): string {
  currentPin = generatePin()
  pinCreatedAt = Date.now()
  return currentPin
}

export function validatePin(pin: string, clientIp: string): boolean {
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

/** The PIN as it is right now, without renewing it (the server prints it at startup). */
export function peekPin(): string {
  return currentPin
}
