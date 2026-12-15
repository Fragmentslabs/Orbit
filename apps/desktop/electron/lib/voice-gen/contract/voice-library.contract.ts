import { describe, expect, it } from 'vitest'
import { encodeWav, tone } from '../domain/wav'
import type { NewVoice, VoiceLibraryPort } from '../ports/storage'

/** What ANY `VoiceLibraryPort` has to do: keep voices by name, replace on re-add, forget on remove. */
export function describeVoiceLibraryContract(name: string, create: () => Promise<{ library: VoiceLibraryPort; dispose?: () => Promise<void> }>): void {
  const voice = (voiceName: string, transcript = 'hello there'): NewVoice => ({
    name: voiceName,
    wav: encodeWav(tone(2000, 24000), 24000),
    transcript,
    referenceSeconds: 2,
    consent: { basis: 'self', statement: 'my own voice', at: 1 },
    createdAt: 1,
  })

  describe(`VoiceLibraryPort contract: ${name}`, () => {
    async function withLibrary(run: (library: VoiceLibraryPort) => Promise<void>) {
      const { library, dispose } = await create()
      try {
        await run(library)
      } finally {
        await dispose?.()
      }
    }

    it('starts empty and lists what was added, with the consent that came with it', () =>
      withLibrary(async (library) => {
        expect(await library.list()).toEqual([])
        await library.add(voice('Ana'))
        const [record] = await library.list()
        expect(record).toMatchObject({ name: 'Ana', kind: 'cloned', transcript: 'hello there', consent: { basis: 'self', statement: 'my own voice' } })
      }))

    it('gives the reference path of a voice and nothing for an unknown one', () =>
      withLibrary(async (library) => {
        await library.add(voice('Ana'))
        expect((await library.get('Ana'))?.referencePath).toMatch(/Ana/)
        expect(await library.get('Nobody')).toBeUndefined()
      }))

    it('replaces a voice added again under the same name', () =>
      withLibrary(async (library) => {
        await library.add(voice('Ana', 'first'))
        await library.add(voice('Ana', 'second'))
        expect(await library.list()).toHaveLength(1)
        expect((await library.get('Ana'))?.record.transcript).toBe('second')
      }))

    it('forgets a removed voice, and removing an unknown one is harmless', () =>
      withLibrary(async (library) => {
        await library.add(voice('Ana'))
        await library.remove('Ana')
        await library.remove('Ana')
        expect(await library.list()).toEqual([])
        expect(await library.get('Ana')).toBeUndefined()
      }))
  })
}
