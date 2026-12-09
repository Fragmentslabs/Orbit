import { describe, expect, it } from 'vitest'
import { stripLeakedReasoning } from './leaked-reasoning'

describe('stripLeakedReasoning', () => {
  it('drops an English sentence and leaves the Portuguese around it whole, URLs included', () => {
    const text =
      'Michael Jackson foi um cantor norte-americano ([Biography](https://www.biography.com/musicians/michael-jackson)).\n\n' +
      'But wait, I should actually call the tool again.\n\n' +
      'Ele nasceu em 1958 e levou o moonwalk ao mundo (3.5 milhões de cópias em um ano).'
    const out = stripLeakedReasoning(text, 'Portuguese')
    expect(out).not.toContain('But wait')
    expect(out).toContain('https://www.biography.com/musicians/michael-jackson')
    expect(out).toContain('(3.5 milhões de cópias em um ano).')
    expect(out).toContain('Michael Jackson foi um cantor')
  })

  it('returns the text untouched when nothing is English, however many dots it has', () => {
    const text = 'Veja em www.exemplo.com.br/a.b e em v2.3.1 — tudo certo.'
    expect(stripLeakedReasoning(text, 'Portuguese')).toBe(text)
  })

  it('gives the same result while the text streams in', () => {
    const text = 'Fonte: https://www.nytimes.com/a/b. Ele morreu em 2009.\n\nI should keep it short and honest.\n\nFim.'
    let raw = ''
    let out = ''
    for (const piece of text.match(/.{1,4}/gs) ?? []) {
      raw += piece
      out = stripLeakedReasoning(raw, 'Portuguese')
    }
    expect(out).toBe(stripLeakedReasoning(text, 'Portuguese'))
    expect(out).toContain('https://www.nytimes.com/a/b.')
  })
})
