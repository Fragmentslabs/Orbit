import os from 'node:os'
import type { LanguageModel } from 'ai'
import type { RuntimeId } from '@shared/agent-runtimes'
import { recordToolWrite } from '../session/write-journal'
import { readJson, removeJson, writeJson } from '../storage'
import { registerBuiltInRuntimeDrivers } from './drivers'
import { RuntimeLanguageModel } from './model/runtime-language-model'
import { runtimeCli, runtimeDriver } from './registry'
import { storageBindingStore } from './session/binding-store'
import { RuntimeSessionManager } from './session/manager'
import { recordRuntimeContextWindow, recordRuntimeWindow } from './usage-store'
import { closeSharedBridge, sharedBridge } from './tools/mcp-bridge'

/**
 * Public entry point of the agent runtimes for the rest of the app.
 * Drivers register themselves through `registry.ts`; nothing here names one.
 */

export { runtimeCatalogProviders, allRuntimeStatuses, runtimeStatus, registerRuntimeDriver } from './registry'
export { registerRuntimesIpc } from './ipc'

registerBuiltInRuntimeDrivers()
export { withRuntimeTurn, type RuntimeTurnContext } from './turn-context'

let manager: RuntimeSessionManager | null = null

function sessionManager(): RuntimeSessionManager {
  manager ??= new RuntimeSessionManager({
    driver: runtimeDriver,
    cli: (driver) => runtimeCli(driver),
    store: storageBindingStore({ readJson, writeJson, removeJson }),
    bridge: sharedBridge,
  })
  return manager
}

export function createRuntimeModel(runtimeId: RuntimeId, modelId: string, effort?: string): LanguageModel {
  return new RuntimeLanguageModel(runtimeId, modelId, {
    manager: sessionManager(),
    bridge: sharedBridge,
    fallbackCwd: () => os.homedir(),
    // Best effort: the journal only hears a write made inside a turn it is tracking.
    onFileWrite: (_sessionId, file) => recordToolWrite(file),
    onRateLimit: (id, event) =>
      recordRuntimeWindow(id, {
        id: event.window,
        ...(event.usedPercent !== undefined ? { usedPercent: event.usedPercent } : {}),
        ...(event.resetsAt !== undefined ? { resetsAt: event.resetsAt } : {}),
        ...(event.rejected ? { rejected: true } : {}),
      }),
    onContextWindow: recordRuntimeContextWindow,
  }, effort)
}

/** Ends the live session of a conversation; `forget` also drops its binding (deleted chat). */
export async function closeRuntimeSession(orbitSessionId: string, forget = false): Promise<void> {
  await manager?.close(orbitSessionId, forget)
}

/** App exit: every CLI process ends, the bindings stay for the next start. */
export async function shutdownRuntimes(): Promise<void> {
  await manager?.closeAll()
  await closeSharedBridge()
}
