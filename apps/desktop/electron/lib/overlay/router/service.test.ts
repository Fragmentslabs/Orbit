import { afterEach, describe, expect, it, vi } from 'vitest'
import { isDeniedApp, isDeniedQuery } from '../../computer/safety'
import type { ResultLine } from './application/route-utterance'
import { OverlayRouterService, ROUTER_IDLE_UNLOAD_MS, type RouterServiceDeps } from './service'
import { app, FakeCatalog, FakeIntentRouter, RecordingActions } from './testing/fakes'

function build(overrides: Partial<RouterServiceDeps> = {}, table: ConstructorParameters<typeof FakeIntentRouter>[0] = {}) {
  const actions = new RecordingActions()
  const catalog = new FakeCatalog([app('Figma', 'com.figma.Desktop'), app('Spotify', 'com.spotify.client'), app('System Settings', 'com.apple.systempreferences')])
  const model = new FakeIntentRouter(table, { intent: 'unknown', confidence: 0.95 })
  const created: string[] = []
  const logs: string[] = []
  const deps: RouterServiceDeps = {
    settings: () => ({ router: true, permission: 'approve' }),
    modelDir: () => '/models/router',
    model: { temperature: 2.45, threshold: 0.845, maxTokens: 48 },
    platform: { catalog, actions },
    isDenied: (target) => ('query' in target ? isDeniedQuery(target.query) : isDeniedApp(target)),
    format: (line: ResultLine) => JSON.stringify(line),
    log: (message) => logs.push(message),
    createModelRouter: (dir) => {
      created.push(dir)
      return model
    },
    ...overrides,
  }
  return { service: new OverlayRouterService(deps), actions, catalog, model, created, logs }
}

afterEach(() => vi.useRealTimers())

describe('OverlayRouterService', () => {
  it('does nothing and loads nothing while the setting is off', async () => {
    const { service, actions, created, catalog } = build({ settings: () => ({ router: false, permission: 'approve' }) })
    expect(await service.handle('abre o figma')).toEqual({ handled: false })
    expect(actions.calls).toEqual([])
    expect(created).toEqual([])
    expect(catalog.listed).toBe(0)
  })

  it('runs a direct command from the rules without ever loading the model', async () => {
    const { service, actions, created, logs } = build()
    const answer = await service.handle('abre o Figma')
    expect(answer).toMatchObject({ handled: true, ok: true })
    expect(JSON.parse((answer as { text: string }).text)).toEqual({ kind: 'opened', app: 'Figma' })
    expect(actions.calls).toEqual(['open:Figma'])
    expect(created).toEqual([])
    expect(logs[0]).toMatch(/^\[overlay-router\] intent=open_application conf=1\.000 route=fast ok=true ms=\d+ model=unloaded/)
  })

  it('consults the model for what the rules do not read, and still validates the arguments by itself', async () => {
    const { service, actions, created } = build({}, { 'quero o spotify': { intent: 'open_application', confidence: 0.97 } })
    // No verb: the rules abstain and the model says open_application, but "quero o spotify" is not an exact
    // app name, so the deterministic step refuses and the chat gets it. A bare exact name does not pass either
    // here because the fake model answers "unknown" for it.
    expect(await service.handle('Quero o spotify')).toMatchObject({ handled: false })
    expect(created).toEqual(['/models/router'])
    expect(actions.calls).toEqual([])
    expect(await service.handle('spotify')).toMatchObject({ handled: false })
  })

  it('INTEGRATION: abstained, unknown and complex sentences reach the chat with no side effect', async () => {
    const { service, actions, logs } = build({}, { 'me ajuda com um relatório': { intent: 'complex_agent_task', confidence: 0.99 } })
    for (const sentence of ['me ajuda com um relatório', 'qual a capital da França', 'bom dia', 'abre o figma e cria um frame', 'abre o documento do contrato']) {
      expect(await service.handle(sentence)).toEqual({ handled: false })
    }
    expect(actions.calls).toEqual([])
    expect(logs.every((l) => l.includes('route=chat'))).toBe(true)
  })

  it('leaves a denylisted app to the chat path', async () => {
    const { service, actions, logs } = build()
    expect(await service.handle('abre o System Settings')).toEqual({ handled: false })
    expect(actions.calls).toEqual([])
    expect(logs[0]).toContain('reason=denied')
  })

  it('works with rules only when the model is not installed', async () => {
    const { service, created, actions } = build({ modelDir: () => null })
    expect(await service.handle('bom dia')).toEqual({ handled: false })
    expect(await service.handle('abaixa o volume')).toMatchObject({ handled: true })
    expect(actions.calls).toEqual(['change:-10', 'set:40'])
    expect(created).toEqual([])
  })

  it('never handles anything on a platform with no adapters', async () => {
    const { service } = build({ platform: null })
    expect(await service.handle('abre o figma')).toEqual({ handled: false })
  })

  it('unloads the model after the idle time and loads it again on demand', async () => {
    vi.useFakeTimers()
    const { service, model, created } = build()
    await service.handle('bom dia')
    expect(service.modelLoaded).toBe(true)
    await vi.advanceTimersByTimeAsync(ROUTER_IDLE_UNLOAD_MS - 1000)
    expect(service.modelLoaded).toBe(true)
    await vi.advanceTimersByTimeAsync(2000)
    expect(service.modelLoaded).toBe(false)
    expect(model.disposed).toBe(1)
    await service.handle('bom dia')
    expect(created).toHaveLength(2)
    await service.unload()
  })

  it('caches the installed-apps index between commands', async () => {
    const { service, catalog } = build()
    await service.handle('abre o figma')
    await service.handle('abre o spotify')
    expect(catalog.listed).toBe(1)
  })
})
