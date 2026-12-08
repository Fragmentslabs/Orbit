import os from 'node:os'
import { randomUUID } from 'node:crypto'
import type { RuntimeUsageReading, RuntimeUsageWindow } from '@shared/agent-runtimes'
import { readJsonLines, writeJsonLine } from '../../cli/jsonl'
import { killTree, spawnAgent } from '../../util/child-process'
import type { CliInfo } from '../../types'

/**
 * Codex's plan limits, asked of Codex itself: `codex app-server` answers `account/rateLimits/read` for
 * the signed-in account. Nothing is read from Codex's credential files, and no model is called.
 */

const TIMEOUT_MS = 12_000

type Json = Record<string, unknown>

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The window's name by its length: Codex gives minutes, the screen knows five hours, a week and a month. */
export function codexWindowId(minutes: number | undefined, fallback: string): string {
  if (minutes === undefined) return fallback
  if (Math.abs(minutes - 300) <= 5) return 'five_hour'
  if (Math.abs(minutes - 10_080) <= 60) return 'seven_day'
  if (minutes >= 40_000 && minutes <= 45_000) return 'monthly'
  return fallback
}

function windowOf(raw: unknown, fallback: string): RuntimeUsageWindow | null {
  if (!isRecord(raw) || typeof raw.usedPercent !== 'number') return null
  const minutes = typeof raw.windowDurationMins === 'number' ? raw.windowDurationMins : undefined
  // Unix seconds; a value that is already in milliseconds is kept.
  const at = typeof raw.resetsAt === 'number' ? (raw.resetsAt < 1e12 ? raw.resetsAt * 1000 : raw.resetsAt) : undefined
  return {
    id: codexWindowId(minutes, fallback),
    usedPercent: Math.max(0, Math.min(100, raw.usedPercent)),
    ...(at !== undefined ? { resetsAt: at } : {}),
  }
}

/** `account/rateLimits/read`'s answer as a reading, or null when it has no window. */
export function parseCodexRateLimits(result: unknown): RuntimeUsageReading | null {
  const snapshot = isRecord(result) && isRecord(result.rateLimits) ? result.rateLimits : null
  if (!snapshot) return null
  const windows = [windowOf(snapshot.primary, 'primary'), windowOf(snapshot.secondary, 'secondary')].filter(
    (w): w is RuntimeUsageWindow => w !== null,
  )
  if (windows.length === 0) return null
  return {
    windows,
    contextWindows: {},
    ...(typeof snapshot.planType === 'string' && snapshot.planType !== 'unknown' ? { plan: snapshot.planType } : {}),
  }
}

export async function readCodexUsage(cli: CliInfo, env: NodeJS.ProcessEnv): Promise<RuntimeUsageReading | null> {
  const child = spawnAgent(cli.path, ['app-server'], { cwd: os.tmpdir(), env })
  const timer = setTimeout(() => killTree(child), TIMEOUT_MS)
  timer.unref?.()
  child.on('error', () => undefined)
  const askId = randomUUID()
  try {
    // The app-server speaks one JSON object per line, without a `jsonrpc` field.
    writeJsonLine(child.stdin!, { id: 'init', method: 'initialize', params: { clientInfo: { name: 'orbit', title: 'Orbit', version: '1' } } })
    writeJsonLine(child.stdin!, { method: 'initialized' })
    writeJsonLine(child.stdin!, { id: askId, method: 'account/rateLimits/read', params: null })
    for await (const message of readJsonLines(child.stdout!)) {
      if (!isRecord(message) || message.id !== askId) continue
      return isRecord(message.error) ? null : parseCodexRateLimits(message.result)
    }
    return null
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    killTree(child)
  }
}
