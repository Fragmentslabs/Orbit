import { describe, expect, it } from 'vitest'
import { evaluateExpression, parseNumberLiteral } from './evaluate'

const val = (s: string, locale: 'pt-BR' | 'en' = 'en') => evaluateExpression(s, { locale })?.value ?? null

describe('evaluateExpression', () => {
  it('handles symbols, precedence and parentheses', () => {
    expect(val('2 + 3')).toBe(5)
    expect(val('2+3*4')).toBe(14)
    expect(val('(2+3)*4')).toBe(20)
    expect(val('2 ^ 3 ^ 2')).toBe(512)
    expect(val('-3 + 5')).toBe(2)
    expect(val('2 × 3 ÷ 4')).toBe(1.5)
    expect(val('10 − 4')).toBe(6)
  })

  it('understands pt-BR and English words', () => {
    expect(val('2 mais 3')).toBe(5)
    expect(val('7 menos 2')).toBe(5)
    expect(val('4 vezes 5')).toBe(20)
    expect(val('3 x 4')).toBe(12)
    expect(val('9 dividido por 3')).toBe(3)
    expect(val('2 elevado a 10')).toBe(1024)
    expect(val('2 plus 3')).toBe(5)
    expect(val('6 times 7')).toBe(42)
    expect(val('8 divided by 2')).toBe(4)
    expect(val('3 multiplied by 3')).toBe(9)
    expect(val('2 to the power of 3')).toBe(8)
    expect(val('quanto é 2 + 2?')).toBe(4)
    expect(val("what's 2 + 2")).toBe(4)
  })

  it('handles percentages', () => {
    expect(val('15% de 200')).toBeCloseTo(30)
    expect(val('15% of 200')).toBeCloseTo(30)
    expect(val('15 por cento de 200')).toBeCloseTo(30)
    expect(val('200 + 10%')).toBeCloseTo(220)
    expect(val('200 - 10%')).toBeCloseTo(180)
    expect(val('50% * 8')).toBeCloseTo(4)
  })

  it('accepts decimal comma and point', () => {
    expect(val('1,5 + 2,5')).toBe(4)
    expect(val('1.5 + 2.5')).toBe(4)
    expect(val('1.234,5 + 1')).toBe(1235.5)
    expect(val('1,234.5 + 1')).toBe(1235.5)
    expect(val('0,500 * 2')).toBe(1)
    expect(val('1.000.000 / 4')).toBe(250000)
  })

  it('formats per locale and hides float noise', () => {
    expect(evaluateExpression('0.1 + 0.2')?.formatted).toBe('0.3')
    expect(evaluateExpression('1000 * 1,5', { locale: 'pt-BR' })?.formatted).toBe('1.500')
    expect(evaluateExpression('1000 * 1.5', { locale: 'en' })?.formatted).toBe('1,500')
    expect(evaluateExpression('10 / 4', { locale: 'pt-BR' })?.formatted).toBe('2,5')
    expect(evaluateExpression('15% de 200')?.expression).toBe('15% × 200')
  })

  it('rejects division by zero and overflow', () => {
    expect(evaluateExpression('1 / 0')).toBeNull()
    expect(evaluateExpression('5 / (3 - 3)')).toBeNull()
    expect(evaluateExpression('10 ^ 1000')).toBeNull()
    expect(evaluateExpression('9'.repeat(400) + ' + 1')).toBeNull()
  })

  it('shows huge but finite numbers in scientific notation', () => {
    expect(evaluateExpression('10 ^ 20')?.formatted).toBe('1e20')
  })

  it('never guesses on ambiguous or non-math text', () => {
    for (const text of [
      '42',
      '2 +',
      '+',
      '',
      'hello world',
      'buy 2 apples',
      'meet at 3 de março',
      '1,234 + 1', // thousands or decimals?
      '12-10-2024',
      '555-1234',
      'v1.2.3 + 1',
      '2(3+4)',
      '2 + abc',
      '15%',
      'de 200',
      '3 e 4',
      '1,,2 + 1',
      '2 + 3\n4 + 5',
      '((2+3)',
      '2 + 3)',
      'x',
      'https://a.com/1+2',
    ]) {
      expect(evaluateExpression(text), text).toBeNull()
    }
  })

  it('does not blow the stack on deep nesting', () => {
    expect(evaluateExpression('('.repeat(100) + '1+1' + ')'.repeat(100))).toBeNull()
    expect(val('((((1+1))))+1')).toBe(3)
  })

  it('is fast (P95 under 10 ms)', () => {
    const samples = ['2 + 3', '15% de 200', '(1.234,5 + 2) * 3 / 4 - 7 ^ 2', 'quanto é 12 vezes 12']
    const times: number[] = []
    for (let i = 0; i < 2000; i++) {
      const start = performance.now()
      evaluateExpression(samples[i % samples.length], { locale: 'pt-BR' })
      times.push(performance.now() - start)
    }
    times.sort((a, b) => a - b)
    expect(times[Math.floor(times.length * 0.95)]).toBeLessThan(10)
  })
})

describe('parseNumberLiteral', () => {
  it('refuses ambiguous groupings', () => {
    expect(parseNumberLiteral('1,234')).toBeNull()
    expect(parseNumberLiteral('1.234')).toBeNull()
    expect(parseNumberLiteral('12,345')).toBeNull()
    expect(parseNumberLiteral('1,5')).toBe(1.5)
    expect(parseNumberLiteral('1234,567')).toBe(1234.567)
    expect(parseNumberLiteral('0.123')).toBe(0.123)
  })
})
