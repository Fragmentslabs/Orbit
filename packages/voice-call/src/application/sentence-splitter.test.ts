import { describe, expect, it } from 'vitest'
import { SentenceSplitter, splitLongSentence } from './sentence-splitter'

function split(text: string, max = 160, chunk = 1000): string[] {
  const splitter = new SentenceSplitter(max)
  const out: string[] = []
  for (let i = 0; i < text.length; i += chunk) out.push(...splitter.push(text.slice(i, i + chunk)))
  out.push(...splitter.flush())
  return out
}

describe('SentenceSplitter', () => {
  it('splits at . ! ? … ; : and newlines', () => {
    expect(split('Oi. Tudo bem? Sim! Veja: isto; aquilo… fim\nOutra linha')).toEqual([
      'Oi.', 'Tudo bem?', 'Sim!', 'Veja:', 'isto;', 'aquilo…', 'fim', 'Outra linha',
    ])
  })

  it('gives the same sentences however the text is chunked', () => {
    const text = 'Primeira frase. Segunda frase, com vírgula? Terceira!'
    for (const size of [1, 2, 5, 1000]) expect(split(text, 160, size)).toEqual(['Primeira frase.', 'Segunda frase, com vírgula?', 'Terceira!'])
  })

  it('never splits inside decimals, times or abbreviations', () => {
    expect(split('Custa 3,5 reais ou 3.5 dólares às 10:30. Fim.')).toEqual(['Custa 3,5 reais ou 3.5 dólares às 10:30.', 'Fim.'])
    expect(split('O Dr. Silva chegou. A Sra. Lima saiu.')).toEqual(['O Dr. Silva chegou.', 'A Sra. Lima saiu.'])
    expect(split('Falou J. K. Rowling hoje.')).toEqual(['Falou J. K. Rowling hoje.'])
  })

  it('waits for the character after a full stop before deciding', () => {
    const splitter = new SentenceSplitter(160)
    expect(splitter.push('Valor 3.')).toEqual([])
    expect(splitter.push('5 reais. Ok')).toEqual(['Valor 3.5 reais.'])
    expect(splitter.flush()).toEqual(['Ok'])
  })

  it('keeps closing quotes with their sentence and groups ?!', () => {
    expect(split('Ele disse "sim." Depois saiu?! Nada.')).toEqual(['Ele disse "sim."', 'Depois saiu?!', 'Nada.'])
  })

  it('splits sentences longer than maxChunkChars at commas, then at spaces', () => {
    const sentence = 'uma frase bem comprida que vai e vem, com várias partes, e nunca termina de verdade até o fim'
    const pieces = split(sentence + '.', 40)
    expect(pieces.every((p) => p.length <= 40)).toBe(true)
    expect(pieces.join(' ').replace(/\s+/g, ' ')).toBe(sentence + '.')
    expect(pieces[0].endsWith(',')).toBe(true)
  })

  it('does not cut a decimal comma while splitting long text', () => {
    const pieces = splitLongSentence('valores de 1,5 e 2,5 e 3,5 e 4,5 e 5,5 e 6,5 e 7,5 e 8,5', 20)
    expect(pieces.join(' ')).toContain('1,5')
    for (const piece of pieces) expect(piece.endsWith(',')).toBe(false)
  })

  it('speaks the first clauses of a long streamed sentence before its full stop arrives', () => {
    const splitter = new SentenceSplitter(40)
    const early = splitter.push('uma frase bem comprida que vai e vem, com várias partes e ainda continua')
    expect(early.length).toBeGreaterThan(0)
    expect(early[0].length).toBeLessThanOrEqual(40)
  })

  it('hard-cuts text without any space only when flushed', () => {
    const splitter = new SentenceSplitter(10)
    expect(splitter.push('aaaaaaaaaaaaaaaaaaaaaaaa')).toEqual([])
    expect(splitter.flush().every((p) => p.length <= 10)).toBe(true)
  })

  it('ignores blank lines', () => {
    expect(split('a\n\n\nb')).toEqual(['a', 'b'])
  })
})

describe('numbered lists', () => {
  it('does not end a sentence at the number of a list item', () => {
    const splitter = new SentenceSplitter(220)
    const sentences = [...splitter.push('Veja os passos:\n1. Como tudo começou.\n2. A fama veio.\n10. Último.\n'), ...splitter.flush()]
    expect(sentences).toEqual(['Veja os passos:', '1. Como tudo começou.', '2. A fama veio.', '10. Último.'])
  })

  it('still ends a sentence at a number that closes a real sentence', () => {
    const splitter = new SentenceSplitter(220)
    expect([...splitter.push('O total foi 42. Depois veio 7. Fim.'), ...splitter.flush()]).toEqual(['O total foi 42.', 'Depois veio 7.', 'Fim.'])
  })
})
