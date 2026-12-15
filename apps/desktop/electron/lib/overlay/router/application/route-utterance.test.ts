import { describe, expect, it } from 'vitest'
import { app, FakeCatalog, FakeIntentRouter, RecordingActions } from '../testing/fakes'
import { routeUtterance, type PermissionLevel, type RouteDeps } from './route-utterance'
import { isDeniedApp, isDeniedQuery } from '../../../computer/safety'

const APPS = [
  app('Figma', 'com.figma.Desktop'),
  app('Spotify', 'com.spotify.client'),
  app('Google Chrome', 'com.google.Chrome'),
  app('Adobe Photoshop 2024'),
  app('Adobe Photoshop 2025'),
  app('System Settings', 'com.apple.systempreferences'),
  app('1Password', 'com.1password.1password'),
]

function setup(
  table: ConstructorParameters<typeof FakeIntentRouter>[0] = {},
  options: { permission?: PermissionLevel; fallback?: ConstructorParameters<typeof FakeIntentRouter>[1] } = {},
) {
  const actions = new RecordingActions()
  const router = new FakeIntentRouter(table, options.fallback)
  const deps: RouteDeps = {
    router,
    catalog: new FakeCatalog(APPS),
    actions,
    permission: options.permission ?? 'approve',
    isDenied: (target) => ('query' in target ? isDeniedQuery(target.query) : isDeniedApp(target)),
  }
  return { actions, router, deps }
}

const open = { intent: 'open_application', confidence: 0.97 } as const
const volume = { intent: 'system_volume', confidence: 0.97 } as const
const url = { intent: 'open_url', confidence: 0.97 } as const
const media = { intent: 'control_media', confidence: 0.97 } as const

describe('routeUtterance', () => {
  it('opens an installed app and says so', async () => {
    const { deps, actions } = setup({ 'abre o Figma': open })
    const outcome = await routeUtterance('abre o Figma', deps)
    expect(outcome).toMatchObject({ handled: true, ok: true, line: { kind: 'opened', app: 'Figma' } })
    expect(actions.calls).toEqual(['open:Figma'])
  })

  it('also reads a sentence with no verb when the name is exact', async () => {
    const { deps, actions } = setup({ spotify: open })
    expect(await routeUtterance('spotify', deps)).toMatchObject({ handled: true, line: { kind: 'opened', app: 'Spotify' } })
    expect(actions.calls).toEqual(['open:Spotify'])
  })

  it('sets and changes the volume with validated arguments', async () => {
    const { deps, actions } = setup({ 'coloca o volume em 40': volume, 'abaixa o volume': volume, 'muta o som': volume })
    expect(await routeUtterance('coloca o volume em 40', deps)).toMatchObject({ handled: true, line: { kind: 'volume', level: 40 } })
    expect(await routeUtterance('abaixa o volume', deps)).toMatchObject({ handled: true, line: { kind: 'volume', level: 30 } })
    expect(await routeUtterance('muta o som', deps)).toMatchObject({ handled: true, line: { kind: 'muted' } })
    expect(actions.calls).toEqual(['set:40', 'change:-10', 'set:30', 'mute'])
  })

  describe('leaves the sentence to the chat', () => {
    it.each([
      ['an abstention', 'abre o Figma', { 'abre o Figma': { intent: 'open_application', confidence: 0.6 } }],
      ['a confident intent that is not allowed', 'traduz bom dia', { 'traduz bom dia': { intent: 'translate', confidence: 0.99 } }],
      ['a confident unknown', 'bom dia', { 'bom dia': { intent: 'unknown', confidence: 0.99 } }],
      ['an app that is not installed', 'abre o Photoshop Elements', { 'abre o Photoshop Elements': open }],
      ['arguments it cannot validate', 'abre uma conversa nova', { 'abre uma conversa nova': open }],
      ['a chained request', 'abre o figma e cria um frame', { 'abre o figma e cria um frame': open }],
      ['a volume sentence with no clear command', 'aumenta o volume 20', { 'aumenta o volume 20': volume }],
      ['a volume above 100', 'volume 140', { 'volume 140': volume }],
      ['a model that thinks volume but the text says otherwise', 'o volume de vendas em 40', { 'o volume de vendas em 40': volume }],
      ['a very long sentence', 'abre o figma '.repeat(20), { ['abre o figma '.repeat(20)]: open }],
    ] as const)('on %s', async (_label, utterance, table) => {
      const { deps, actions } = setup({ ...table })
      const outcome = await routeUtterance(utterance, deps)
      expect(outcome.handled).toBe(false)
      expect(actions.calls).toEqual([])
    })

    it('when the router throws', async () => {
      const { deps } = setup()
      deps.router.route = async () => {
        throw new Error('boom')
      }
      expect(await routeUtterance('abre o figma', deps)).toEqual({ handled: false, reason: 'router-error' })
    })
  })

  it('never opens an app on the hard denylist, by name or by bundle', async () => {
    const { deps, actions } = setup({
      'abre os ajustes do sistema': open,
      'abre o System Settings': open,
      'abre o 1Password': open,
    })
    for (const text of ['abre os ajustes do sistema', 'abre o System Settings', 'abre o 1Password']) {
      const outcome = await routeUtterance(text, deps)
      expect(outcome).toMatchObject({ handled: false, reason: 'denied' })
    }
    expect(actions.calls).toEqual([])
  })

  it('does not open an app when a denylisted bundle hides behind an innocent name', async () => {
    const actions = new RecordingActions()
    const deps: RouteDeps = {
      router: new FakeIntentRouter({ 'abre o Cofre': open }),
      catalog: new FakeCatalog([app('Cofre', 'com.bitwarden.desktop')]),
      actions,
      permission: 'full',
      isDenied: (target) => ('query' in target ? isDeniedQuery(target.query) : isDeniedApp(target)),
    }
    expect(await routeUtterance('abre o Cofre', deps)).toMatchObject({ handled: false, reason: 'denied' })
    expect(actions.calls).toEqual([])
  })

  it('asks which app when the name is ambiguous, and opens nothing', async () => {
    const { deps, actions } = setup({ 'abre o photoshop': open, 'abre o adobe photoshop': open })
    const outcome = await routeUtterance('abre o adobe photoshop', deps)
    expect(outcome).toMatchObject({ handled: true, ok: false, line: { kind: 'ambiguous', options: ['Adobe Photoshop 2024', 'Adobe Photoshop 2025'] } })
    expect(actions.calls).toEqual([])
  })

  it('leaves opening an app to the chat when the overlay asks before acting', async () => {
    const { deps, actions } = setup({ 'abre o Figma': open }, { permission: 'ask' })
    expect(await routeUtterance('abre o Figma', deps)).toMatchObject({ handled: false, reason: 'needs-approval' })
    expect(actions.calls).toEqual([])
  })

  it('still sets the volume at the ask level (nothing in the gate covers it)', async () => {
    const { deps } = setup({ 'volume 40': volume }, { permission: 'ask' })
    expect(await routeUtterance('volume 40', deps)).toMatchObject({ handled: true })
  })

  it('reports an open failure and does not hand it to the chat (no silent retry of a side effect)', async () => {
    const { deps, actions } = setup({ 'abre o Figma': open })
    actions.failOpen = true
    const outcome = await routeUtterance('abre o Figma', deps)
    expect(outcome).toMatchObject({ handled: true, ok: false, line: { kind: 'failed', what: 'open', app: 'Figma' } })
    expect(actions.calls).toEqual(['open:Figma'])
  })

  it('respects a stricter threshold than the adapter', async () => {
    const { deps } = setup({ 'abre o Figma': { intent: 'open_application', confidence: 0.9 } })
    expect((await routeUtterance('abre o Figma', { ...deps, minConfidence: 0.95 })).handled).toBe(false)
  })

  describe('open_url', () => {
    it('opens a known site and a spelled-out https address', async () => {
      const { deps, actions } = setup({ 'abre o youtube': url, 'abre https://github.com/orbit': url })
      expect(await routeUtterance('abre o youtube', deps)).toMatchObject({ handled: true, ok: true, line: { kind: 'url', host: 'youtube.com' } })
      expect(await routeUtterance('abre https://github.com/orbit', deps)).toMatchObject({ handled: true, line: { kind: 'url', host: 'github.com' } })
      expect(actions.calls).toEqual(['url:https://www.youtube.com/', 'url:https://github.com/orbit'])
    })

    it('prefers an installed app that has the same name as a site', async () => {
      const apps = [app('YouTube')]
      const { deps, actions } = setup({ 'abre o youtube': url })
      deps.catalog = new FakeCatalog(apps)
      expect(await routeUtterance('abre o youtube', deps)).toMatchObject({ handled: true, line: { kind: 'opened', app: 'YouTube' } })
      expect(actions.calls).toEqual(['open:YouTube'])
    })

    it.each([
      ['a name that is not on the list', 'abre o site da minha empresa'],
      ['a chained request', 'abre o youtube e toca uma música'],
      ['a javascript: address', 'abre javascript:alert(1)'],
      ['a file: address', 'abre file:///etc/passwd'],
      ['a local address', 'abre http://localhost:3000'],
      ['an address with credentials', 'abre https://user:pw@example.com/'],
      ['two addresses', 'abre github.com e gitlab.com'],
    ])('leaves %s to the chat even when the model is sure', async (_label, text) => {
      const { deps, actions } = setup({ [text]: url })
      expect(await routeUtterance(text, deps)).toMatchObject({ handled: false, reason: 'invalid-args' })
      expect(actions.calls).toEqual([])
    })

    it('leaves it to the chat when the overlay asks before acting', async () => {
      const { deps, actions } = setup({ 'abre o youtube': url }, { permission: 'ask' })
      expect(await routeUtterance('abre o youtube', deps)).toMatchObject({ handled: false, reason: 'needs-approval' })
      expect(actions.calls).toEqual([])
    })

    it('reports a failure and does not retry it through the chat', async () => {
      const { deps, actions } = setup({ 'abre o youtube': url })
      actions.failUrl = true
      expect(await routeUtterance('abre o youtube', deps)).toMatchObject({ handled: true, ok: false, line: { kind: 'failed', what: 'url' } })
      expect(actions.calls).toHaveLength(1)
    })
  })

  describe('control_media', () => {
    it.each([
      ['pausa a música', 'pause'],
      ['próxima música', 'next'],
      ['música anterior', 'previous'],
      ['play', 'play'],
    ] as const)('sends %s as %s to the player and says which', async (text, action) => {
      const { deps, actions } = setup({ [text]: media })
      expect(await routeUtterance(text, deps)).toMatchObject({ handled: true, ok: true, line: { kind: 'media', action, player: 'Spotify' } })
      expect(actions.calls).toEqual([`media:${action}`])
    })

    it('works at the ask level, like the volume', async () => {
      const { deps } = setup({ pausa: media }, { permission: 'ask' })
      expect(await routeUtterance('pausa', deps)).toMatchObject({ handled: true })
    })

    it('leaves it to the chat when there is no player to address', async () => {
      const { deps, actions } = setup({ 'pausa a música': media })
      actions.player = null
      expect(await routeUtterance('pausa a música', deps)).toMatchObject({ handled: false, reason: 'no-player' })
    })

    it.each(['toca uma música do Queen', 'pausa e abre o figma', 'volta a música', 'quero ouvir música'])('does not guess for %s', async (text) => {
      const { deps, actions } = setup({ [text]: media })
      expect(await routeUtterance(text, deps)).toMatchObject({ handled: false, reason: 'invalid-args' })
      expect(actions.calls).toEqual([])
    })
  })
})
