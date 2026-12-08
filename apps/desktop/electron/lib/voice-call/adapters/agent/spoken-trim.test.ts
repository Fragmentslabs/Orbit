import { describe, expect, it } from 'vitest'
import type { ChatMessage, MessagePart } from '@shared/chat'
import { trimToSpoken } from './spoken-trim'

const text = (id: string, value: string): MessagePart => ({ id, type: 'text', text: value, state: 'done' })
const tool = (id: string): MessagePart => ({ id, type: 'tool', tool: 'read', state: 'done' })
const message = (parts: MessagePart[]): ChatMessage => ({ id: 'm', role: 'assistant', parts, createdAt: 1 })
const prose = (m: ChatMessage | null) => m?.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])) ?? null
const identity = (t: string) => t

describe('trimToSpoken', () => {
  it('cuts at the end of a verbatim spoken prefix', () => {
    const out = trimToSpoken(message([text('a', 'One two. Three four.')]), 'One two.', { normalize: identity })
    expect(prose(out)).toEqual(['One two. …'])
  })

  it('drops unheard prose parts but keeps the tools', () => {
    const m = message([text('a', 'Checking.'), tool('t'), text('b', 'It works fine.')])
    const out = trimToSpoken(m, 'Checking.', { normalize: identity, marker: '[x]' })
    expect(prose(out)).toEqual(['Checking. [x]'])
    expect(out?.parts.map((p) => p.type)).toEqual(['text', 'tool'])
  })

  it('cuts inside a later part', () => {
    const m = message([text('a', 'Checking.'), tool('t'), text('b', 'It works fine today.')])
    const out = trimToSpoken(m, 'Checking.\nIt works', { normalize: identity })
    expect(prose(out)).toEqual(['Checking.', 'It works …'])
  })

  it('estimates by share when the voice spelled things out', () => {
    // 'Costs 5 dollars today' is spoken as 'Costs five dollars today'.
    const written = 'Costs 5 dollars today and tomorrow as well.'
    const spoken = 'Costs five dollars'
    const out = trimToSpoken(message([text('a', written)]), spoken, { normalize: (t) => t.replace('5', 'five') })
    const cut = prose(out)?.[0] ?? ''
    expect(cut.endsWith(' …')).toBe(true)
    expect(written.startsWith(cut.slice(0, -2))).toBe(true)
    expect(cut.length).toBeLessThan(written.length)
  })

  it('returns null when everything was heard or there is no prose', () => {
    expect(trimToSpoken(message([text('a', 'All of it.')]), 'All of it.', { normalize: identity })).toBeNull()
    expect(trimToSpoken(message([tool('t')]), 'x', { normalize: identity })).toBeNull()
  })

  it('does not touch text that is not the answer', () => {
    const attachment: MessagePart = { id: 'x', type: 'text', text: 'FILE', state: 'done', source: 'attachment' }
    const out = trimToSpoken(message([attachment, text('a', 'Hello there friend.')]), 'Hello', { normalize: identity })
    expect(out?.parts[0]).toBe(attachment)
    expect(prose(out)).toEqual(['FILE', 'Hello …'])
  })

  it('does not mutate its input', () => {
    const original = message([text('a', 'Hello there friend.')])
    const copy = structuredClone(original)
    trimToSpoken(original, 'Hello', { normalize: identity })
    expect(original).toEqual(copy)
  })
})
