import { describe, expect, it } from 'vitest'
import { VisualBlockFilter } from './visual-block-filter'

function run(deltas: string[]): string {
  const filter = new VisualBlockFilter()
  return deltas.map((delta) => filter.push(delta)).join('') + filter.flush()
}

describe('VisualBlockFilter', () => {
  it('drops a fenced block whose content arrives after the opening', () => {
    expect(run(['Veja o fluxo:\n``', '`mermaid\ngraph TD\n  A-->B(', '"ok")\n``', '`\nPronto.'])).toBe('Veja o fluxo:\n\nPronto.')
  })

  it('drops an unclosed fence until the end', () => {
    expect(run(['Aqui:\n```orbit-ui\n{"type":"table"'])).toBe('Aqui:\n')
  })

  it('drops table rows and keeps the prose around them', () => {
    expect(run(['Resumo:\n| a | b |\n|---|---|\n| 1 | 2 |\nFim.'])).toBe('Resumo:\nFim.')
  })

  it('keeps inline code and a lone backtick', () => {
    expect(run(['use `npm i` e pronto'])).toBe('use `npm i` e pronto')
    expect(run(['só um `'])).toBe('só um `')
  })
})
