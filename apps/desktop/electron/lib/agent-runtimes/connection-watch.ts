import { isRuntimeUsable, type RuntimeConnectionLost, type RuntimeId, type RuntimeStatus } from '@shared/agent-runtimes'
import { allRuntimeStatuses, runtimeStatus } from './registry'

/**
 * Keeps an eye on the plan providers (agent CLIs) that were connected. When one stops answering —
 * the CLI was busy, the network dropped, the session expired — it is read again from scratch a few
 * times before the person is bothered; only when every try fails `onLost` fires, once, and it is
 * armed again the next time the provider is seen connected.
 */

const CHECK_MS = 60_000
/** Waits before each new attempt to reconnect, after the first failed reading. */
const RETRY_DELAYS_MS = [3_000, 10_000, 30_000]

const connected = new Set<RuntimeId>()
const reported = new Set<RuntimeId>()
const retrying = new Set<RuntimeId>()
let timer: ReturnType<typeof setInterval> | null = null

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function lostFrom(status: RuntimeStatus): RuntimeConnectionLost {
  return {
    id: status.id,
    label: status.label,
    reason: status.installed && status.auth.kind === 'signed-out' ? 'signed-out' : 'unavailable',
    ...(status.error ? { detail: status.error } : {}),
    ...(status.canSignIn ? { canSignIn: true } : {}),
    ...(status.signInWithCode ? { signInWithCode: true } : {}),
  }
}

/** Marks the usable providers as connected; returns the ones that were connected and no longer are. */
function observe(statuses: RuntimeStatus[]): RuntimeStatus[] {
  const down: RuntimeStatus[] = []
  for (const status of statuses) {
    if (isRuntimeUsable(status)) {
      connected.add(status.id)
      reported.delete(status.id)
    } else if (connected.has(status.id)) {
      down.push(status)
    }
  }
  return down
}

async function reconnect(id: RuntimeId, onLost: (lost: RuntimeConnectionLost) => void): Promise<void> {
  if (retrying.has(id)) return
  retrying.add(id)
  try {
    let last: RuntimeStatus | null = null
    for (const delay of [0, ...RETRY_DELAYS_MS]) {
      if (delay) await sleep(delay)
      last = await runtimeStatus(id, true)
      if (last && isRuntimeUsable(last)) {
        connected.add(id)
        reported.delete(id)
        return
      }
      // A signed-out CLI needs the person: asking it again changes nothing.
      if (last?.installed && last.auth.kind === 'signed-out') break
    }
    if (last && !reported.has(id)) {
      reported.add(id)
      connected.delete(id)
      onLost(lostFrom(last))
    }
  } finally {
    retrying.delete(id)
  }
}

async function check(onLost: (lost: RuntimeConnectionLost) => void): Promise<void> {
  // Connected ones are read again from the CLI; the rest only from the cache, so the check stays cheap.
  const statuses = await Promise.all(
    [...connected].map((id) => runtimeStatus(id, true)),
  ).then((fresh) => fresh.filter((s): s is RuntimeStatus => s !== null))
  const others = (await allRuntimeStatuses()).filter((s) => !connected.has(s.id))
  for (const status of observe([...statuses, ...others])) void reconnect(status.id, onLost)
}

export function startRuntimeConnectionWatch(onLost: (lost: RuntimeConnectionLost) => void): void {
  if (timer) return
  void check(onLost).catch(() => undefined)
  timer = setInterval(() => void check(onLost).catch(() => undefined), CHECK_MS)
  timer.unref?.()
}

export function stopRuntimeConnectionWatch(): void {
  if (timer) clearInterval(timer)
  timer = null
}
