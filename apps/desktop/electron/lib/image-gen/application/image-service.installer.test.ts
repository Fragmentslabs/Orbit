import { describe, expect, it } from 'vitest'
import { CollectingEvents, FakeGenerator, MemoryCatalog, MemoryLibrary, MemoryModelStore } from '../adapters/fake/fakes'
import { nodeCodec } from '../adapters/node/codec'
import { generatorSpec } from '../contract/fixtures'
import type { EngineInstallerPort } from '../ports/engine-installer'
import { EngineRegistry } from './engine-registry'
import { ImageService } from './image-service'

class FakeInstaller implements EngineInstallerPort {
  readonly totalBytes = 1_000
  installed = false
  calls = 0
  async state() {
    return { installed: this.installed, receivedBytes: 0 }
  }
  async install(onProgress: (bytes: number) => void) {
    this.calls++
    onProgress(500)
    onProgress(1_000)
    this.installed = true
  }
}

function setup() {
  const installer = new FakeInstaller()
  const events = new CollectingEvents()
  const store = new MemoryModelStore()
  const service = new ImageService({
    catalog: new MemoryCatalog([generatorSpec()]),
    store,
    library: new MemoryLibrary(),
    events,
    engines: new EngineRegistry().registerGenerator(new FakeGenerator({ stepMs: 0 })),
    codec: nodeCodec,
    totalMemGb: () => 16,
    installer,
  })
  return { service, installer, events }
}

const until = async (predicate: () => boolean) => {
  for (let i = 0; i < 400 && !predicate(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
}

describe('engine install with the first model', () => {
  it('adds the engine to the size and shows a not-yet-usable model as not installed', async () => {
    const { service } = setup()
    expect((await service.models())[0]).toMatchObject({ state: 'not-installed', totalBytes: 4_001_000 })
  })

  it('installs the engine before the weights, in one progress bar', async () => {
    const { service, installer, events } = setup()
    await service.startDownload('test-gen')
    await until(() => events.downloadEvents.some((e) => e.done))
    const last = events.downloadEvents.at(-1)!
    expect(installer.calls).toBe(1)
    expect(last).toMatchObject({ done: true, receivedBytes: 4_001_000, totalBytes: 4_001_000 })
    expect(last.error).toBeUndefined()
    expect((await service.models())[0]).toMatchObject({ state: 'installed', totalBytes: 4_000_000 })
  })

  it('does not fetch the engine again when it is already there', async () => {
    const { service, installer, events } = setup()
    installer.installed = true
    await service.startDownload('test-gen')
    await until(() => events.downloadEvents.some((e) => e.done))
    expect(installer.calls).toBe(0)
    expect(events.downloadEvents.at(-1)).toMatchObject({ receivedBytes: 4_000_000, totalBytes: 4_000_000 })
  })
})
