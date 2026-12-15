import { describe, expect, it } from 'vitest'
import type { MediaAction } from '../domain/media'
import type { SystemActions } from '../ports/system-actions'

/** One process a platform adapter started. */
export interface StartedProcess {
  readonly file: string
  readonly args: readonly string[]
}

/** An adapter wired to a fake operating system. `world.player` is the media player that "runs", if any. */
export interface SystemUnderTest {
  readonly actions: SystemActions
  readonly started: () => readonly StartedProcess[]
  /** Transport commands the fake OS actually received. */
  readonly transportSent: () => number
  /** The only executables the adapter may start. */
  readonly allowedExecutables: readonly string[]
}

const ACTIONS: MediaAction[] = ['play', 'pause', 'next', 'previous']

/**
 * What every `SystemActions` adapter has to satisfy on every platform: a closed set of executables,
 * addresses passed as whole arguments (never glued into a script), volume clamped to 0..100, and no
 * transport command when there is no player to receive it. Run it against a fake OS.
 */
export function describeSystemActionsConformance(name: string, create: (world: { player: string | null }) => SystemUnderTest): void {
  describe(`SystemActions conformance: ${name}`, () => {
    it('starts only executables from its fixed set', async () => {
      const sut = create({ player: 'Spotify' })
      await sut.actions.openUrl('https://example.com/a?b=1')
      await sut.actions.setVolume(40)
      await sut.actions.changeVolume(-10)
      await sut.actions.mute()
      for (const action of ACTIONS) await sut.actions.controlMedia(action)
      expect(sut.started().length).toBeGreaterThan(0)
      for (const process of sut.started()) expect(sut.allowedExecutables).toContain(process.file)
    })

    it('passes the address as one whole argument', async () => {
      const sut = create({ player: null })
      const url = 'https://example.com/a?b=1&c=%22;rm%20-rf'
      await sut.actions.openUrl(url)
      const carrying = sut.started().filter((p) => p.args.some((arg) => arg.includes('example.com')))
      expect(carrying).toHaveLength(1)
      expect(carrying[0].args.filter((arg) => arg.includes('example.com'))).toEqual([url])
    })

    it.each(['file:///etc/passwd', 'javascript:alert(1)', 'ms-settings:', '--version', 'https://exa mple.com', ''])('refuses to open %j and starts nothing', async (url) => {
      const sut = create({ player: null })
      await expect(sut.actions.openUrl(url)).rejects.toThrow()
      expect(sut.started()).toEqual([])
    })

    it('keeps the volume between 0 and 100 and reports mute', async () => {
      const sut = create({ player: null })
      expect((await sut.actions.setVolume(150)).level).toBe(100)
      expect((await sut.actions.setVolume(-20)).level).toBe(0)
      const up = await sut.actions.changeVolume(10)
      expect(up.level).toBeGreaterThanOrEqual(0)
      expect(up.level).toBeLessThanOrEqual(100)
      expect((await sut.actions.mute()).muted).toBe(true)
      const set = await sut.actions.setVolume(30)
      expect(set).toEqual({ level: 30, muted: false })
    })

    it('reports the player that received a transport command', async () => {
      for (const action of ACTIONS) {
        const sut = create({ player: 'Spotify' })
        const result = await sut.actions.controlMedia(action)
        expect(result?.player).toMatch(/spotify/i)
        expect(sut.transportSent()).toBe(1)
      }
    })

    it('sends nothing and answers null when there is no player', async () => {
      const sut = create({ player: null })
      for (const action of ACTIONS) expect(await sut.actions.controlMedia(action)).toBeNull()
      expect(sut.transportSent()).toBe(0)
    })
  })
}
