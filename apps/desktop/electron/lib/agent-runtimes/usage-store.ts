import type { RuntimeId, RuntimeUsage, RuntimeUsageReading, RuntimeUsageWindow } from '@shared/agent-runtimes'
import { readJson, writeJson } from '../storage'

/**
 * What each runtime last said about the plan limits and the context window of its models.
 * It is kept on disk, so the limits show before the first turn after a restart. A window
 * whose reset time has passed is not shown: the CLI has not said what it is now.
 */

const STORAGE_KEY = 'runtime-usage'

const usages = new Map<RuntimeId, RuntimeUsage>()
const listeners = new Set<(id: RuntimeId, usage: RuntimeUsage) => void>()
let loaded: Promise<void> | null = null

function load(): Promise<void> {
  loaded ??= readJson<Record<string, RuntimeUsage>>(STORAGE_KEY)
    .then((saved) => {
      for (const [id, usage] of Object.entries(saved ?? {})) usages.set(id as RuntimeId, usage)
    })
    .catch(() => undefined)
  return loaded
}

function save(): void {
  void writeJson(STORAGE_KEY, Object.fromEntries(usages)).catch(() => undefined)
}

function current(id: RuntimeId): RuntimeUsage {
  return usages.get(id) ?? { windows: [], contextWindows: {}, updatedAt: 0 }
}

function commit(id: RuntimeId, usage: RuntimeUsage): void {
  usages.set(id, usage)
  save()
  for (const listener of listeners) listener(id, visible(usage))
}

function visible(usage: RuntimeUsage): RuntimeUsage {
  const now = Date.now()
  return { ...usage, windows: usage.windows.filter((w) => w.resetsAt === undefined || w.resetsAt > now) }
}

export function recordRuntimeWindow(id: RuntimeId, window: RuntimeUsageWindow): void {
  const before = current(id)
  const windows = [...before.windows.filter((w) => w.id !== window.id), window]
  commit(id, { ...before, windows, updatedAt: Date.now() })
}

/**
 * A whole reading, asked for without a turn: the windows are the plan's present state, so they replace
 * the old ones (a window that is gone stays gone); the context windows are added to what is known.
 */
export function recordRuntimeReading(id: RuntimeId, reading: RuntimeUsageReading): void {
  const before = current(id)
  commit(id, {
    ...before,
    ...(reading.plan ? { plan: reading.plan } : {}),
    windows: reading.windows.length > 0 ? reading.windows : before.windows,
    contextWindows: { ...before.contextWindows, ...reading.contextWindows },
    updatedAt: Date.now(),
  })
}

export function recordRuntimeContextWindow(id: RuntimeId, modelId: string, tokens: number): void {
  const before = current(id)
  if (before.contextWindows[modelId] === tokens) return
  commit(id, { ...before, contextWindows: { ...before.contextWindows, [modelId]: tokens }, updatedAt: Date.now() })
}

export async function runtimeUsage(id: RuntimeId): Promise<RuntimeUsage | undefined> {
  await load()
  const usage = usages.get(id)
  return usage ? visible(usage) : undefined
}

export function onRuntimeUsage(listener: (id: RuntimeId, usage: RuntimeUsage) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
