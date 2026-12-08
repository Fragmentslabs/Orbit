import os from 'node:os'
import type { RuntimeUsageReading, RuntimeUsageWindow } from '@shared/agent-runtimes'
import { AcpConnection } from '../acp/connection'
import type { AcpFlavor } from '../acp/session'
import { killTree, spawnAgent } from '../../util/child-process'
import type { CliInfo } from '../../types'

/**
 * Grok's plan usage, asked of Grok itself: an extension method of its ACP agent, `_x.ai/billing`, answers
 * for the signed-in account. It reports one billing period (a week or a month) and how much of its
 * credit is used. No model is called, and no credential file is read.
 */

const TIMEOUT_MS = 12_000
const DAY_MS = 86_400_000

type Json = Record<string, unknown>

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function creditPercent(config: Json): number | null {
  // proto3 JSON leaves a zero out: a period with no usage yet has no percent at all.
  if (config.creditUsagePercent === undefined) return 0
  return typeof config.creditUsagePercent === 'number' && Number.isFinite(config.creditUsagePercent)
    ? Math.max(0, Math.min(100, config.creditUsagePercent))
    : null
}

/** `_x.ai/billing`'s answer as a reading, or null when it has no period. */
export function parseGrokBilling(result: unknown): RuntimeUsageReading | null {
  const config = isRecord(result) && isRecord(result.config) ? result.config : null
  const period = config && isRecord(config.currentPeriod) ? config.currentPeriod : null
  if (!config || !period) return null
  const used = creditPercent(config)
  if (used === null) return null
  const start = Date.parse(typeof period.start === 'string' ? period.start : '')
  const end = Date.parse(typeof period.end === 'string' ? period.end : '')
  const days = Number.isFinite(start) && Number.isFinite(end) ? (end - start) / DAY_MS : Number.NaN
  const window: RuntimeUsageWindow = {
    id: days >= 25 ? 'monthly' : days >= 5 ? 'seven_day' : 'billing_period',
    usedPercent: used,
    ...(Number.isFinite(end) ? { resetsAt: end } : {}),
  }
  return { windows: [window], contextWindows: {} }
}

export async function readGrokUsage(cli: CliInfo, flavor: AcpFlavor): Promise<RuntimeUsageReading | null> {
  const child = spawnAgent(cli.path, flavor.argv, { cwd: os.tmpdir(), env: flavor.env() })
  const timer = setTimeout(() => killTree(child), TIMEOUT_MS)
  timer.unref?.()
  child.on('error', () => undefined)
  const connection = new AcpConnection(child, {
    onNotification: () => undefined,
    onRequest: async () => {
      throw new Error('Not supported while reading the usage.')
    },
    onClose: () => undefined,
  })
  try {
    const init = await connection.request<Json>('initialize', {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    })
    // The caller reads only for a signed-in person, so this `authenticate` opens no page.
    const methodId = flavor.authMethodId?.(init)
    if (methodId) await connection.request('authenticate', { methodId }).catch(() => undefined)
    return parseGrokBilling(await connection.request('_x.ai/billing', {}))
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    killTree(child)
  }
}
