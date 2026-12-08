import os from 'node:os'

/** Which address of this machine a phone on the same network can reach. */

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
