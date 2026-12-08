import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RuntimeSessionManager, type AcquireRequest } from './manager'
import { memoryBindingStore, type BindingStore } from './binding-store'
import { McpBridge } from '../tools/mcp-bridge'
import { fakeDriver, type FakeDriver } from '../testing/fake-driver'

let bridge: McpBridge

beforeEach(async () => {
  bridge = new McpBridge()
  await bridge.start()
})

afterEach(async () => {
  await bridge.close()
})

function managerFor(driver: FakeDriver, store: BindingStore = memoryBindingStore()) {
  return new RuntimeSessionManager({
    driver: (id) => (id === driver.id ? driver : undefined),
    cli: (d) => d.detect(),
    store,
    bridge: async () => bridge,
  })
}

const request = (over: Partial<AcquireRequest> = {}): AcquireRequest => ({
  runtimeId: 'acp:fake',
  orbitSessionId: 'chat_1',
  modelId: 'm1',
  instructions: 'rules v1',
  toolNames: ['a', 'b'],
  cwd: '/work',
  extraDirectories: [],
  ...over,
})

describe('RuntimeSessionManager', () => {
  it('reuses the live session for the same conversation and settings', async () => {
    const driver = fakeDriver({ script: () => [] })
    const manager = managerFor(driver)
    const first = await manager.acquire(request())
    first.release()
    const second = await manager.acquire(request())
    second.release()
    expect(first.isNew).toBe(true)
    expect(second.isNew).toBe(false)
    expect(second.session).toBe(first.session)
    expect(driver.opened).toHaveLength(1)
    await manager.closeAll()
  })

  it('resumes the native session after a restart, from the binding', async () => {
    const store = memoryBindingStore()
    const driver = fakeDriver({ script: () => [] })
    const before = managerFor(driver, store)
    const lease = await before.acquire(request())
    const nativeId = lease.session.nativeSessionId
    lease.release()
    await before.closeAll()

    const after = managerFor(driver, store)
    const resumed = await after.acquire(request())
    expect(resumed.isNew).toBe(false)
    expect(driver.opened[1].resumeNativeSessionId).toBe(nativeId)
    resumed.release()
    await after.closeAll()
  })

  it('starts a new session with the handoff when the resume fails', async () => {
    const store = memoryBindingStore()
    await store.set('chat_1', {
      runtimeId: 'acp:fake',
      nativeSessionId: 'gone',
      fingerprint: 'x',
      cwd: '/work',
      modelId: 'm1',
      updatedAt: 0,
    })
    const driver = fakeDriver({ script: () => [], failResumeOf: 'gone' })
    const manager = managerFor(driver, store)
    const lease = await manager.acquire(request())
    expect(lease.isNew).toBe(true)
    expect((await store.get('chat_1'))?.nativeSessionId).toBe(lease.session.nativeSessionId)
    lease.release()
    await manager.closeAll()
  })

  it('resumes with the new settings when the tools change', async () => {
    const driver = fakeDriver({ script: () => [] })
    const manager = managerFor(driver)
    const first = await manager.acquire(request())
    first.release()
    const second = await manager.acquire(request({ toolNames: ['a', 'b', 'c'] }))
    expect(driver.opened).toHaveLength(2)
    expect(driver.opened[1].resumeNativeSessionId).toBe(first.session.nativeSessionId)
    expect(second.isNew).toBe(false)
    expect(driver.closed).toEqual([first.session.nativeSessionId])
    second.release()
    await manager.closeAll()
  })

  it('sends the instructions again to a per-turn driver only when they change', async () => {
    const driver = fakeDriver({ script: () => [], capabilities: { systemPrompt: 'per-turn' } })
    const manager = managerFor(driver)
    const a = await manager.acquire(request())
    a.release()
    const b = await manager.acquire(request())
    b.release()
    const c = await manager.acquire(request({ instructions: 'rules v2' }))
    c.release()
    expect([a.sendInstructions, b.sendInstructions, c.sendInstructions]).toEqual([true, false, true])
    // New instructions do not need a new session for this style.
    expect(driver.opened).toHaveLength(1)
    await manager.closeAll()
  })

  it('refuses a second turn while one runs, and a CLI older than the minimum', async () => {
    const driver = fakeDriver({ script: () => [] })
    const manager = managerFor(driver)
    const lease = await manager.acquire(request())
    await expect(manager.acquire(request())).rejects.toMatchObject({ kind: 'refused' })
    lease.release()
    await manager.closeAll()

    const old = fakeDriver({ script: () => [], minVersion: '2.0.0', version: '1.9.9' })
    await expect(managerFor(old).acquire(request())).rejects.toMatchObject({ kind: 'version-too-old' })
  })

  it('keeps one-shot calls out of the conversation binding', async () => {
    const store = memoryBindingStore()
    const driver = fakeDriver({ script: () => [] })
    const manager = managerFor(driver, store)
    const lease = await manager.acquire(request({ oneShot: true }))
    expect(lease.bridgeKey).toBeNull()
    lease.release()
    expect(await store.get('chat_1')).toBeNull()
    expect(manager.liveCount()).toBe(0)
  })
})
