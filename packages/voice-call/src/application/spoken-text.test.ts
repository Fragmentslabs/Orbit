import { describe, expect, it } from 'vitest'
import { cutAtWordBoundary, cutSpokenText } from './spoken-text'

const segments = [
  { text: 'Primeira frase aqui.', durationMs: 1000 },
  { text: 'Segunda frase bem longa.', durationMs: 2000 },
  { text: 'Terceira.', durationMs: 500 },
]

describe('cutSpokenText', () => {
  it('returns nothing before anything played and everything once all played', () => {
    expect(cutSpokenText(segments, 0)).toBe('')
    expect(cutSpokenText(segments, 3500)).toBe('Primeira frase aqui. Segunda frase bem longa. Terceira.')
    expect(cutSpokenText(segments, 99999)).toBe('Primeira frase aqui. Segunda frase bem longa. Terceira.')
  })

  it('keeps finished sentences whole', () => {
    expect(cutSpokenText(segments, 1000)).toBe('Primeira frase aqui.')
  })

  it('cuts the sentence in progress at a word boundary', () => {
    // 1000 + 1000 of 2000 -> half of "Segunda frase bem longa." = 12 chars -> "Segunda frase" is 13
    expect(cutSpokenText(segments, 2000)).toBe('Primeira frase aqui. Segunda')
    expect(cutSpokenText(segments, 2700)).toBe('Primeira frase aqui. Segunda frase bem')
  })

  it('cuts inside the first sentence and skips segments without audio', () => {
    expect(cutSpokenText([{ text: 'skipped', durationMs: 0 }, ...segments], 500)).toBe('Primeira')
  })

  it('returns empty when the cut falls inside the first word', () => {
    expect(cutSpokenText(segments, 100)).toBe('')
  })
})

describe('cutAtWordBoundary', () => {
  it('never returns a partial word', () => {
    const text = 'um dois três quatro'
    for (let i = 0; i <= 20; i++) {
      const cut = cutAtWordBoundary(text, i / 20)
      expect(text.startsWith(cut)).toBe(true)
      expect(cut === '' || cut === text || text[cut.length] === ' ').toBe(true)
    }
  })
})
