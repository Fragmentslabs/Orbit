import { describe, expect, it } from 'vitest'
import { classifySelection, detectLanguage } from './classify'
import { clampChipText, suggestChips } from './chips'

const kind = (text: string, userLanguage: 'pt' | 'en' = 'pt') => classifySelection(text, { userLanguage }).kind

describe('classifySelection', () => {
  it('recognises the structured kinds', () => {
    expect(kind('https://example.com/a?b=1')).toBe('url')
    expect(kind('www.orbit.app')).toBe('url')
    expect(kind('ana.silva@example.com')).toBe('email')
    expect(kind('15% de 200')).toBe('expression')
    expect(kind('2 + 3')).toBe('expression')
    expect(kind('R$ 1.234,50')).toBe('number')
    expect(kind('42')).toBe('number')
    expect(kind('$19.99')).toBe('number')
  })

  it('recognises code', () => {
    expect(kind('const total = items.reduce((a, b) => a + b, 0);')).toBe('code')
    expect(kind('def soma(a, b):\n    return a + b')).toBe('code')
    expect(kind('<div className="x">hi</div>')).toBe('code')
    expect(kind('SELECT id FROM users WHERE id = 1')).toBe('code')
  })

  it('distinguishes word, phrase and paragraph', () => {
    expect(kind('serendipidade')).toBe('word')
    expect(kind('Vamos marcar a reunião para amanhã de manhã')).toBe('phrase')
    const long =
      'O projeto avançou bastante nesta semana. Fizemos a migração dos dados para o novo servidor. Também revisamos o plano de testes com a equipe. Ainda falta atualizar a documentação para os novos usuários.'
    expect(kind(long)).toBe('paragraph')
  })

  it('flags prose in another language than the reader', () => {
    const en = classifySelection('We will meet tomorrow morning to review the plan for this week', { userLanguage: 'pt' })
    expect(en.kind).toBe('foreign')
    expect(en.language).toBe('en')
    expect(kind('Wir treffen uns morgen früh, um den Plan für diese Woche zu besprechen')).toBe('foreign')
    expect(kind('We will meet tomorrow morning to review the plan', 'en')).toBe('phrase')
  })

  it('does not guess when unsure', () => {
    expect(classifySelection('').confidence).toBe(0)
    expect(kind('   ')).toBe('unknown')
    expect(kind('@@ ## !!')).toBe('unknown')
    expect(kind('x1 9z 77 q')).toBe('unknown')
    // Too short / too ambiguous to place in a language: stays a phrase, never "foreign".
    expect(kind('ok sim')).not.toBe('foreign')
    expect(kind('Paris Texas')).not.toBe('foreign')
    // Prose with parentheses is not code.
    expect(kind('Falamos ontem (de manhã) sobre isso')).not.toBe('code')
  })

  it('is fast on long input', () => {
    const text = 'lorem ipsum dolor sit amet '.repeat(700)
    const start = performance.now()
    classifySelection(text, { userLanguage: 'pt' })
    expect(performance.now() - start).toBeLessThan(25)
  })
})

describe('detectLanguage', () => {
  it('needs enough evidence', () => {
    expect(detectLanguage('hello')).toBeNull()
    expect(detectLanguage('the quick brown fox')).toBeNull()
    expect(detectLanguage('o gato está em cima da mesa e não quer descer')?.language).toBe('pt')
    expect(detectLanguage('la casa de mi madre está en el centro de la ciudad')?.language).toBe('es')
  })
})

describe('suggestChips', () => {
  const c = (text: string, ctx = {}) => suggestChips(classifySelection(text, { userLanguage: 'pt' }), { length: text.length, ...ctx })

  it('offers only what fits', () => {
    expect(c('serendipidade')).toEqual(['translate', 'explain', 'search'])
    expect(c('We will meet tomorrow morning to review the plan for this week')).toEqual(['translate', 'explain'])
    expect(c('const a = () => 1;')).toEqual(['explain'])
    expect(c('https://example.com')).toEqual([])
    expect(c('2 + 3')).toEqual([])
    expect(c('ana@example.com')).toEqual([])
    expect(c('@@ ##')).toEqual([])
  })

  it('summarizes only long text', () => {
    const long = 'Fizemos a migração dos dados para o novo servidor. '.repeat(8)
    expect(c(long)).toContain('summarize')
    expect(c('Vamos marcar a reunião para amanhã de manhã')).not.toContain('summarize')
  })

  it('offers improve writing in a text input', () => {
    expect(suggestChips(null, { inTextInput: true })).toEqual(['improve'])
    expect(suggestChips(null, {})).toEqual([])
    expect(c('Vamos marcar a reunião para amanhã de manhã', { inTextInput: true })).toContain('improve')
    // Code in an input is not prose to polish.
    expect(c('const a = () => 1;', { inTextInput: true })).toEqual(['explain'])
  })
})

describe('clampChipText', () => {
  it('trims and caps what a chip may send', () => {
    expect(clampChipText('  oi  ')).toBe('oi')
    expect(clampChipText('a'.repeat(9000)).length).toBe(4000)
  })
})
