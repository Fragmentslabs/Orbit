import type { RuntimeId } from '@shared/agent-runtimes'

/**
 * The link between an Orbit conversation and the native session of a CLI. It is
 * what lets a chat continue in the same CLI session after the app restarts.
 * Orbit's own history stays the source of truth: losing a binding only costs a
 * new native session with a handoff, never a message.
 */
export interface RuntimeBinding {
  runtimeId: RuntimeId
  nativeSessionId: string
  fingerprint: string
  /** Hash of the instructions last sent (for `per-turn` drivers). */
  instructionsHash?: string
  cwd: string
  modelId: string
  updatedAt: number
}

export interface BindingStore {
  get(orbitSessionId: string): Promise<RuntimeBinding | null>
  set(orbitSessionId: string, binding: RuntimeBinding): Promise<void>
  delete(orbitSessionId: string): Promise<void>
}

export function memoryBindingStore(): BindingStore {
  const map = new Map<string, RuntimeBinding>()
  return {
    async get(id) {
      return map.get(id) ?? null
    },
    async set(id, binding) {
      map.set(id, binding)
    },
    async delete(id) {
      map.delete(id)
    },
  }
}

const KEY_SEGMENT = /^[a-zA-Z0-9_-]+$/

/** Kept in Orbit's JSON storage, one file per conversation. */
export function storageBindingStore(storage: {
  readJson<T>(key: string): Promise<T | null>
  writeJson(key: string, value: unknown): Promise<void>
  removeJson(key: string): Promise<void>
}): BindingStore {
  const key = (id: string) => {
    if (!KEY_SEGMENT.test(id)) throw new Error(`Invalid session id for a runtime binding: ${id}`)
    return `runtime-bindings/${id}`
  }
  return {
    get: (id) => storage.readJson<RuntimeBinding>(key(id)),
    set: (id, binding) => storage.writeJson(key(id), binding),
    delete: (id) => storage.removeJson(key(id)),
  }
}
