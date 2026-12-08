import { describe, expect, it } from 'vitest'
import { looksUnfinished } from './unfinished-turn'

describe('looksUnfinished', () => {
  it.each([
    ['eu queria saber se', 'pt'],
    ['eu fui ao mercado e', 'pt'],
    ['isso funciona porque', 'pt'],
    ['vou falar com o', 'pt'],
    ['primeiro,', 'pt'],
    ['I wanted to ask about the', 'en'],
    ['it works but', 'en'],
    ['one of', 'en'],
    ['so then…', undefined],
    ['eu queria saber se', 'pt-BR'],
  ])('%s is unfinished (%s)', (text, language) => {
    expect(looksUnfinished(text, language)).toBe(true)
  })

  it.each([
    ['eu queria saber o preço', 'pt'],
    ['Tudo bem.', 'pt'],
    ['Pode ser?', 'pt'],
    ['it works great', 'en'],
    ['', 'pt'],
  ])('%s is finished (%s)', (text, language) => {
    expect(looksUnfinished(text, language)).toBe(false)
  })

  it('uses the language of the call, not the other one', () => {
    expect(looksUnfinished('pergunto porque', 'en')).toBe(false)
    expect(looksUnfinished('I ask because', 'pt')).toBe(false)
    expect(looksUnfinished('pergunto porque')).toBe(true)
  })
})
