import { describe, expect, it } from 'vitest'
import { renderHandoff, splitPrompt, withHandoff } from './prompt-input'

describe('splitPrompt', () => {
  it('keeps the system text apart and takes only the messages after the last answer', () => {
    const split = splitPrompt([
      { role: 'system', content: 'rules' },
      { role: 'user', content: [{ type: 'text', text: 'one' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'answer' }] },
      { role: 'user', content: [{ type: 'text', text: 'two' }] },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'three' },
          { type: 'file', mediaType: 'image/png', data: { type: 'data', data: 'data:image/png;base64,AAAA' } },
          { type: 'file', mediaType: 'application/pdf', data: { type: 'data', data: 'BBBB' } },
        ],
      },
    ])
    expect(split.instructions).toBe('rules')
    expect(split.text).toBe('two\n\nthree')
    expect(split.images).toEqual([{ mediaType: 'image/png', data: 'AAAA' }])
    expect(split.earlier).toBe('[user]\none\n\n[assistant]\nanswer')
    expect(withHandoff(split)).toContain('<earlier-conversation>')
  })

  it('has no handoff on the first message of a conversation', () => {
    const split = splitPrompt([{ role: 'user', content: [{ type: 'text', text: 'hi' }] }])
    expect(split.earlier).toBe('')
    expect(withHandoff(split)).toBe('hi')
  })

  it('keeps the newest part of a long handoff', () => {
    const long = 'x'.repeat(50)
    const text = renderHandoff(
      [
        { role: 'user', content: [{ type: 'text', text: `old ${long}` }] },
        { role: 'assistant', content: [{ type: 'text', text: `new ${long}` }] },
      ],
      70,
    )
    expect(text.startsWith('…\n')).toBe(true)
    expect(text).toContain('new')
    expect(text).not.toContain('old')
  })
})

describe('splitPrompt earlier images', () => {
  it('keeps the newest images of the earlier turns for a new session', () => {
    const png = (n: number) => ({ type: 'file' as const, mediaType: 'image/png', data: { type: 'data' as const, data: `data:image/png;base64,IMG${n}` } })
    const split = splitPrompt([
      { role: 'user', content: [{ type: 'text', text: 'a' }, png(1), png(2), png(3)] },
      { role: 'assistant', content: [{ type: 'text', text: 'seen' }] },
      { role: 'user', content: [{ type: 'text', text: 'b' }, png(4), png(5), png(6)] },
      { role: 'assistant', content: [{ type: 'text', text: 'seen too' }] },
      { role: 'user', content: [{ type: 'text', text: 'now' }, png(7)] },
    ])
    expect(split.images).toEqual([{ mediaType: 'image/png', data: 'IMG7' }])
    expect(split.earlierImages.map((i) => i.data)).toEqual(['IMG3', 'IMG4', 'IMG5', 'IMG6'])
  })
})
