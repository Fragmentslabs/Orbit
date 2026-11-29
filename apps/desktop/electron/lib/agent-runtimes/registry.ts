import type { CatalogProvider } from '@shared/chat'
import {
  isRuntimeUsable,
  type RuntimeId,
  type RuntimeStatus,
  runtimeStatusToCatalogProvider,
} from '@shared/agent-runtimes'
import { compareVersions } from './cli/resolve'
import type { AgentRuntimeDriver, CliInfo } from './types'
import { recordRuntimeReading, runtimeUsage } from './usage-store'

/**
 * The only module that knows which drivers exist. The status of each runtime
 * (installed, version, sign-in, models) is cached for a minute: reading it
 * starts the CLI, and the model picker asks often.
 */

const drivers = new Map<RuntimeId, AgentRuntimeDriver>()

export function registerRuntimeDriver(driver: AgentRuntimeDriver): void {
  drivers.set(driver.id, driver)
  cliCache.delete(driver.id)
  statusCache.delete(driver.id)
}

export function unregisterRuntimeDriver(id: RuntimeId): void {
  drivers.delete(id)
  cliCache.delete(id)
  statusCache.delete(id)
}

export function runtimeDriver(id: RuntimeId): AgentRuntimeDriver | undefined {
  return drivers.get(id)
}

export function runtimeDrivers(): AgentRuntimeDriver[] {
  return [...drivers.values()]
}

const CACHE_MS = 60_000
/** A status with an error is read again soon: the CLI may have been busy, or the person fixed it outside Orbit. */
const ERROR_CACHE_MS = 10_000

function cacheMs(status: RuntimeStatus): number {
  return status.error ? ERROR_CACHE_MS : CACHE_MS
}
/** How long a reading of the plan stands before the CLI is asked again. */
const USAGE_READ_MS = 2 * 60_000
const usageReadAt = new Map<RuntimeId, number>()
const usageReading = new Set<RuntimeId>()

/**
 * Asks a signed-in CLI for its plan limits and context windows, in the background: the status does not
 * wait for it, and the screen hears the answer through the usage store. At most once in `USAGE_READ_MS`.
 */
function readUsageInBackground(driver: AgentRuntimeDriver, cli: CliInfo, status: RuntimeStatus, force: boolean): void {
  if (!driver.readUsage || status.auth.kind === 'signed-out' || status.models.length === 0) return
  const last = usageReadAt.get(driver.id) ?? 0
  if (usageReading.has(driver.id) || (!force && Date.now() - last < USAGE_READ_MS)) return
  usageReading.add(driver.id)
  usageReadAt.set(driver.id, Date.now())
  void driver
    .readUsage(
      cli,
      status.models.map((m) => m.id),
    )
    .then((reading) => {
      if (reading) recordRuntimeReading(driver.id, reading)
    })
    .catch(() => undefined)
    .finally(() => usageReading.delete(driver.id))
}

const cliCache = new Map<RuntimeId, { at: number; cli: CliInfo | null }>()
const statusCache = new Map<RuntimeId, { at: number; status: RuntimeStatus }>()

export async function runtimeCli(driver: AgentRuntimeDriver, refresh = false): Promise<CliInfo | null> {
  const cached = cliCache.get(driver.id)
  if (!refresh && cached && Date.now() - cached.at < CACHE_MS) return cached.cli
  const cli = await driver.detect().catch(() => null)
  cliCache.set(driver.id, { at: Date.now(), cli })
  return cli
}

export async function runtimeStatus(id: RuntimeId, refresh = false): Promise<RuntimeStatus | null> {
  const driver = drivers.get(id)
  if (!driver) return null
  // The plan usage changes with every turn: it is read again whenever the status is read, not cached.
  const withUsage = async (status: RuntimeStatus): Promise<RuntimeStatus> => {
    const usage = await runtimeUsage(id)
    return usage ? { ...status, usage } : status
  }
  const cached = statusCache.get(id)
  if (!refresh && cached && Date.now() - cached.at < cacheMs(cached.status)) return withUsage(cached.status)
  const cli = await runtimeCli(driver, refresh)
  let status: RuntimeStatus
  const installCommand = driver.installCommand?.()
  if (!cli) {
    status = { id, label: driver.label, installed: false, minVersion: driver.minVersion, auth: { kind: 'unknown' }, models: [], nativeTools: driver.capabilities.nativeTools, ...(installCommand ? { installCommand } : {}), ...(driver.signIn ? { canSignIn: true } : {}), ...(driver.signInWithCode ? { signInWithCode: true } : {}) }
  } else {
    const auth = await driver.authStatus(cli).catch((err) => ({ kind: 'unknown' as const, reason: String(err) }))
    let error: string | undefined
    const models = await driver.listModels(cli, auth).catch((err: unknown) => {
      // The CLI's own words: "this client is no longer supported" tells the person more than an empty list.
      error = (err instanceof Error ? err.message : String(err)).replace(/\s+/gu, ' ').trim().slice(0, 400)
      return []
    })
    status = {
      id,
      label: driver.label,
      installed: true,
      path: cli.path,
      version: cli.version,
      minVersion: driver.minVersion,
      outdated: driver.minVersion ? compareVersions(cli.version, driver.minVersion) < 0 : false,
      auth,
      models,
      nativeTools: driver.capabilities.nativeTools,
      ...(error && models.length === 0 ? { error } : {}),
      ...(installCommand ? { installCommand } : {}),
      ...(driver.signIn ? { canSignIn: true } : {}),
      ...(driver.signInWithCode ? { signInWithCode: true } : {}),
    }
  }
  statusCache.set(id, { at: Date.now(), status })
  const read = cli && driver.readUsage ? cli : null
  if (read) readUsageInBackground(driver, read, status, refresh)
  return withUsage(status)
}

export async function allRuntimeStatuses(refresh = false): Promise<RuntimeStatus[]> {
  const statuses = await Promise.all(runtimeDrivers().map((d) => runtimeStatus(d.id, refresh)))
  return statuses.filter((s): s is RuntimeStatus => s !== null)
}

/** The runtimes that can run a turn now, from the cache when it is fresh. */
export async function runtimeCatalogProviders(): Promise<CatalogProvider[]> {
  const statuses = await allRuntimeStatuses()
  return statuses.filter(isRuntimeUsable).map(runtimeStatusToCatalogProvider)
}
