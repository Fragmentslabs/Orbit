import { describe, expect, it } from 'vitest'
import type { VoiceDelivery } from '@orbit/shared/voice-call'
import { SpokenDigest } from './spoken-digest'

function run(deltas: string[]): string {
  const digest = new SpokenDigest()
  return deltas.map((delta) => digest.push(delta)).join('') + digest.flush()
}

const long = (word: string, n: number) => Array.from({ length: n }, () => word).join(' ')

describe('SpokenDigest', () => {
  it('lets a short answer through whole', () => {
    expect(run(['Abre às oito. Fecha às dez. Domingo não abre.'])).toBe('Abre às oito. Fecha às dez. Domingo não abre.')
  })

  it('says the opening of each long paragraph and leaves the rest for the screen', () => {
    const text = `Teto é a cantora virtual. ${long('detalhe', 50)}.\n\nO outro Teto é o rapper. ${long('mais', 50)}.\n`
    const spoken = run([text])
    expect(spoken).toContain('Teto é a cantora virtual.')
    expect(spoken).toContain('O outro Teto é o rapper.')
    expect(spoken).not.toContain('mais')
  })

  it('decides the same way when the text arrives in small pieces', () => {
    const text = `Primeira frase curta. ${long('x', 50)}. Terceira que não deve sair.\nSegunda linha.\n`
    expect(run(text.match(/.{1,7}/gs) ?? [])).toBe(run([text]))
  })

  it('stops speaking after the total budget', () => {
    const lines = Array.from({ length: 12 }, (_, i) => `${long('palavra', 20)} ${i}.\n`).join('')
    const words = run([lines]).split(/\s+/).filter(Boolean).length
    expect(words).toBeLessThan(160)
    expect(words).toBeGreaterThan(100)
  })
})

function runMode(delivery: VoiceDelivery, deltas: string[]): { spoken: string; held: string } {
  const digest = new SpokenDigest(delivery)
  const spoken = deltas.map((delta) => digest.push(delta)).join('') + digest.flush()
  return { spoken, held: digest.heldText() }
}

describe('SpokenDigest delivery modes', () => {
  const story = `Teto é a cantora virtual. ${long('detalhe', 80)}.\n\nO outro Teto é o rapper. ${long('mais', 80)}.\n`

  it('all: speaks the whole story and holds nothing', () => {
    const { spoken, held } = runMode('all', [story])
    expect(spoken).toBe(story)
    expect(held).toBe('')
  })

  it('screen: says nothing and holds the whole text', () => {
    const text = 'Abre às oito. Fecha às dez.\nDomingo não abre.'
    const { spoken, held } = runMode('screen', [text])
    expect(spoken).toBe('')
    expect(held).toBe(text)
  })

  it('digest: holds exactly what it did not say, with the line breaks between paragraphs', () => {
    const { spoken, held } = runMode('digest', [story])
    expect(spoken).toContain('Teto é a cantora virtual.')
    expect(spoken).toContain('O outro Teto é o rapper.')
    expect(spoken).not.toContain('detalhe')
    expect(held).toContain('detalhe')
    expect(held).toContain('\n')
    expect(held).toContain('mais')
    expect(held).not.toContain('cantora virtual')
  })

  it('holds the same text however the answer is chunked', () => {
    const pieces = story.match(/.{1,7}/gs) ?? []
    expect(runMode('digest', pieces).held).toBe(runMode('digest', [story]).held)
  })
})
