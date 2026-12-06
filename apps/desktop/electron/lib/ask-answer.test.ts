import { describe, expect, it } from 'vitest'
import { OWN_ANSWER_NOTE, formatAskAnswer, formatAskLine, isOwnAnswer } from '@shared/chat'

describe('question answer', () => {
  it('option and free text go separately, with the text labeled', () => {
    expect(formatAskAnswer(['PostgreSQL'], ' with pgvector ', 'Note')).toBe(
      'PostgreSQL\nNote: with pgvector',
    )
  })

  it('several options are not confused with the text (which may have a comma)', () => {
    expect(formatAskAnswer(['A', 'B'], 'no tests, for now', 'Note')).toBe(
      'A, B\nNote: no tests, for now',
    )
  })

  it('with no option marked the text is the answer, without a label', () => {
    expect(formatAskAnswer([], 'something else', 'Note')).toBe('something else')
  })

  it('only an option, or nothing', () => {
    expect(formatAskAnswer(['A'], '  ', 'Note')).toBe('A')
    expect(formatAskAnswer([], undefined, 'Note')).toBe('')
  })

  it('the line for the agent aligns the note under the arrow', () => {
    expect(formatAskLine(0, 'Which database?', 'PostgreSQL\nNote: with pgvector')).toBe(
      '1. Which database?\n   → PostgreSQL\n     Note: with pgvector',
    )
  })

  it('flags an answer written in the user\'s own words, so the agent does not fall back to an option', () => {
    const options = ['Close 03 with the color bar', 'Close 03 without it']
    expect(isOwnAnswer(options, 'continue from the 2nd')).toBe(true)
    expect(formatAskLine(0, 'Next step?', 'continue from the 2nd', options)).toBe(
      `1. Next step?\n   → continue from the 2nd\n   ${OWN_ANSWER_NOTE}`,
    )
  })

  it('does not flag a picked option, with or without a note, nor a question without options', () => {
    const options = ['A', 'B']
    expect(isOwnAnswer(options, 'A')).toBe(false)
    expect(isOwnAnswer(options, 'A, B')).toBe(false)
    expect(isOwnAnswer(options, 'A\nNote: but only the backend')).toBe(false)
    expect(isOwnAnswer(undefined, 'anything')).toBe(false)
    expect(isOwnAnswer([], 'anything')).toBe(false)
    expect(formatAskLine(0, 'Q?', 'A', options)).toBe('1. Q?\n   → A')
  })
})
