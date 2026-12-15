import { describe, expect, it } from 'vitest'
import { SOUND_DEFAULTS, type SoundJobEvent, type SoundRecord, type SoundSetup } from '@shared/sound-gen'
import { SoundEngineError } from '../domain/errors'
import type { GenerateInput, SoundAudio, SoundEnginePort, SoundEngineStatus } from '../ports/sound-engine'
import type { SoundEventsPort, SoundSettings, SoundStorePort } from '../ports/storage'
import { SoundService } from './sound-service'

class FakeEngine implements SoundEnginePort {
  readonly engine = 'fake'
  calls: GenerateInput[] = []

  constructor(private readonly audio: SoundAudio) {}

  async generate(input: GenerateInput): Promise<SoundAudio> {
    this.calls.push(input)
    input.onProgress({ stage: 'loading' })
    return this.audio
  }

  status(): SoundEngineStatus {
    return { running: false }
  }

  async release(): Promise<void> {}
}

/** A generation that never finishes on its own: only an abort ends it. */
class BlockingEngine implements SoundEnginePort {
  readonly engine = 'blocking'

  async generate(input: GenerateInput): Promise<SoundAudio> {
    input.onProgress({ stage: 'generating' })
    await new Promise<void>((_resolve, reject) => {
      input.signal.addEventListener('abort', () => reject(new SoundEngineError('cancelled', 'cancelled')), { once: true })
    })
    return { wav: new Uint8Array(), durationMs: 0 }
  }

  status(): SoundEngineStatus {
    return { running: true }
  }

  async release(): Promise<void> {}
}

class FakeStore implements SoundStorePort {
  settingsValue: SoundSettings = { binaryPath: '/bin/sa3-generate', modelsDir: '/models', variant: 'small-sfx' }
  ready = true
  records: SoundRecord[] = []
  audio = new Map<string, Uint8Array>()

  async settings(): Promise<SoundSettings> {
    return this.settingsValue
  }

  async saveSettings(settings: SoundSettings): Promise<void> {
    this.settingsValue = settings
  }

  async inspect(settings: SoundSettings): Promise<SoundSetup> {
    return { ...settings, ready: this.ready, missing: this.ready ? [] : ['binary'] }
  }

  async history(): Promise<SoundRecord[]> {
    return this.records
  }

  async saveHistory(records: SoundRecord[]): Promise<void> {
    this.records = records
  }

  async saveAudio(id: string, wav: Uint8Array): Promise<void> {
    this.audio.set(id, wav)
  }

  async readAudio(id: string): Promise<Uint8Array> {
    return this.audio.get(id)!
  }

  async deleteAudio(id: string): Promise<void> {
    this.audio.delete(id)
  }
}

/** Collects the events and resolves when the job ends. */
function jobEvents(): { port: SoundEventsPort; list: SoundJobEvent[]; done: Promise<SoundJobEvent> } {
  const list: SoundJobEvent[] = []
  let resolveDone: (event: SoundJobEvent) => void = () => {}
  const done = new Promise<SoundJobEvent>((resolve) => {
    resolveDone = resolve
  })
  return {
    list,
    done,
    port: {
      job: (event) => {
        list.push(event)
        if (event.stage === 'done' || event.stage === 'error' || event.stage === 'cancelled') resolveDone(event)
      },
    },
  }
}

function ids(): () => string {
  let n = 0
  return () => `id-${++n}`
}

describe('SoundService', () => {
  it('generates, saves the WAV and the record, and clamps the knobs', async () => {
    const engine = new FakeEngine({ wav: new Uint8Array([1, 2, 3]), durationMs: 5000 })
    const store = new FakeStore()
    const events = jobEvents()
    const service = new SoundService({ engine, store, events: events.port, now: () => 1000, newId: ids(), random: () => 0.5 })

    const { jobId } = await service.generate({ prompt: '  rain  ', durationSeconds: 500, steps: 999 })
    const event = await events.done

    expect(event.jobId).toBe(jobId)
    expect(event.stage).toBe('done')
    expect(event.record).toMatchObject({ prompt: 'rain', durationMs: 5000, genMs: 0, steps: SOUND_DEFAULTS.maxSteps, variant: 'small-sfx', origin: 'lab' })
    expect(event.record?.seed).toBe(Math.floor(0.5 * (2 ** 31 - 1)))
    expect(engine.calls[0]?.durationSeconds).toBe(120)
    expect(store.records).toHaveLength(1)
    expect(store.audio.get(event.record!.id)).toEqual(new Uint8Array([1, 2, 3]))
  })

  it('refuses a second job while one runs, and cancelling ends the first', async () => {
    const engine = new BlockingEngine()
    const store = new FakeStore()
    const events = jobEvents()
    const service = new SoundService({ engine, store, events: events.port, newId: ids() })

    const { jobId } = await service.generate({ prompt: 'a' })
    await expect(service.generate({ prompt: 'b' })).rejects.toMatchObject({ code: 'busy' })
    expect(service.cancel(jobId)).toBe(true)
    expect((await events.done).stage).toBe('cancelled')
  })

  it('refuses to generate before the setup is ready', async () => {
    const store = new FakeStore()
    store.ready = false
    const service = new SoundService({ engine: new FakeEngine({ wav: new Uint8Array(), durationMs: 0 }), store, events: jobEvents().port, newId: ids() })
    await expect(service.generate({ prompt: 'a' })).rejects.toMatchObject({ code: 'setup' })
  })

  it('refuses an empty prompt', async () => {
    const service = new SoundService({ engine: new FakeEngine({ wav: new Uint8Array(), durationMs: 0 }), store: new FakeStore(), events: jobEvents().port, newId: ids() })
    await expect(service.generate({ prompt: '   ' })).rejects.toMatchObject({ code: 'invalid-request' })
  })

  it('favorites and deletes a recording', async () => {
    const store = new FakeStore()
    const events = jobEvents()
    const service = new SoundService({ engine: new FakeEngine({ wav: new Uint8Array([9]), durationMs: 1000 }), store, events: events.port, now: () => 1, newId: ids() })

    await service.generate({ prompt: 'a' })
    const record = (await events.done).record!

    expect(await service.setFavorite(record.id, true)).toMatchObject({ favorite: true })
    await service.deleteRecording(record.id)
    expect(store.records).toHaveLength(0)
    expect(store.audio.has(record.id)).toBe(false)
  })
})
