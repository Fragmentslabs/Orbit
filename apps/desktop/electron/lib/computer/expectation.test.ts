import sharp from 'sharp'
import { beforeAll, describe, expect, it } from 'vitest'
import { evaluate, freezeIdentity, hasExpectation, matchElements, seenLine } from './expectation'
import { createFakeDriver } from './fake-driver'
import { observe } from './observe'
import { createRegistry } from './registry'

let png: Buffer
beforeAll(async () => {
  png = await sharp({ create: { width: 2000, height: 1600, channels: 3, background: '#fff' } }).png().toBuffer()
})

async function record(mutate?: (tree: import('./types').TreeSnapshot) => void) {
  const driver = createFakeDriver(png)
  driver.mutate = (tree) => mutate?.(tree)
  const { record } = await observe(driver, createRegistry(), {
    sessionId: 's',
    app: 'com.apple.TextEdit',
    includeTree: true,
    includeScreenshot: false,
    maxNodes: 100,
    maxScreenshotEdge: 1000,
    enhance: false,
  })
  return record
}

describe('evaluate', () => {
  it('element_appears matches by role and label', async () => {
    const r = await record()
    expect(evaluate(r, { element_appears: { role: 'button', text: 'Salvar' } }).verified).toBe(true)
    const miss = evaluate(r, { element_appears: { role: 'button', text: 'Cancelar' } })
    expect(miss.verified).toBe(false)
    expect(seenLine(miss)).toContain('no element matches')
  })

  it('element_vanishes holds once the element is gone, and says what remains otherwise', async () => {
    const present = await record()
    const gone = await record((t) => t.nodes.splice(3, 1))
    const exp = { element_vanishes: { role: 'button', text: 'Salvar' } }
    expect(evaluate(present, exp).verified).toBe(false)
    expect(seenLine(evaluate(present, exp))).toContain('still 1 match')
    expect(evaluate(gone, exp).verified).toBe(true)
  })

  it('element_vanishes by identity: a different element with the same role does not count', async () => {
    const before = await record()
    const save = [...before.elements.values()].find((h) => h.title === 'Salvar')!
    const identity = freezeIdentity(save)
    const renamed = await record((t) => (t.nodes[3].title = 'Salvar como'))
    expect(evaluate(renamed, { element_vanishes: { identity } }).verified).toBe(true)
    expect(evaluate(before, { element_vanishes: { identity } }).verified).toBe(false)
  })

  it('label_matches checks the label of the found element', async () => {
    const r = await record((t) => (t.nodes[3].title = 'Salvo'))
    expect(evaluate(r, { label_matches: { find: { role: 'button' }, equals: 'Salvo' } }).verified).toBe(true)
    const wrong = evaluate(r, { label_matches: { find: { role: 'button' }, equals: 'Salvar' } })
    expect(wrong.verified).toBe(false)
    expect(seenLine(wrong)).toContain('"Salvo"')
    expect(evaluate(r, { label_matches: { find: { role: 'button' }, contains: 'salv' } }).verified).toBe(true)
    expect(evaluate(r, { label_matches: { find: { role: 'slider' }, contains: 'x' } }).verified).toBe(false)
  })

  it('the text/gone fields keep working and all checks must hold', async () => {
    const r = await record()
    expect(evaluate(r, { text: 'Salvar', gone: 'Nada' }).verified).toBe(true)
    expect(evaluate(r, { text: 'Salvar', gone: 'Salvar' }).verified).toBe(false)
    expect(evaluate(r, { text: 'Sem título' }).verified).toBe(true)
  })

  it('an empty expectation is not an expectation', async () => {
    expect(hasExpectation({})).toBe(false)
    expect(hasExpectation({ text: 'x' })).toBe(true)
    expect(matchElements(await record(), {})).not.toHaveLength(0)
  })
})
