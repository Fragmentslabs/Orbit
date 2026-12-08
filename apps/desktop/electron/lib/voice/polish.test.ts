import { afterEach, describe, expect, it, vi } from 'vitest'
import { polishDictation, type PolishModelCaller } from './polish'

const raw = 'hm so we meet on tuesday no wednesday at the office with the team'
const clean = 'So we meet on Wednesday at the office with the team.'

afterEach(() => vi.restoreAllMocks())

describe('polishDictation', () => {
  it('returns the polished text on success', async () => {
    const call = vi.fn<PolishModelCaller>(async () => clean)
    const result = await polishDictation(raw, { language: 'en' }, call)
    expect(result).toEqual({ text: clean, polished: true, original: raw })
    expect(call.mock.calls[0][0].prompt).toContain(raw)
  })

  it('skips short utterances without calling the model', async () => {
    const call = vi.fn<PolishModelCaller>(async () => 'x')
    const result = await polishDictation('hm ok so yes', {}, call)
    expect(result).toEqual({ text: 'hm ok so yes', polished: false, original: 'hm ok so yes' })
    expect(call).not.toHaveBeenCalled()
  })

  it('falls back to the raw text when there is no model', async () => {
    const result = await polishDictation(raw, {}, async () => null)
    expect(result).toEqual({ text: raw, polished: false, original: raw })
  })

  it('fails open on errors', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const result = await polishDictation(raw, {}, async () => {
      throw new Error('boom')
    })
    expect(result.polished).toBe(false)
    expect(result.text).toBe(raw)
  })

  it('fails open on timeout and aborts the call', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    let aborted = false
    const call: PolishModelCaller = ({ signal }) =>
      new Promise<string>((resolve) => {
        signal.addEventListener('abort', () => {
          aborted = true
        })
        setTimeout(() => resolve(clean), 500)
      })
    const result = await polishDictation(raw, { timeoutMs: 20 }, call)
    expect(result.text).toBe(raw)
    expect(result.polished).toBe(false)
    expect(aborted).toBe(true)
  })

  it('keeps the raw text when the guard rejects the output', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const result = await polishDictation(raw, {}, async () => `Sure, here is the text: ${clean}`)
    expect(result).toEqual({ text: raw, polished: false, original: raw })
  })

  it('does not call the model when already aborted', async () => {
    const call = vi.fn<PolishModelCaller>(async () => clean)
    const controller = new AbortController()
    controller.abort()
    const result = await polishDictation(raw, { signal: controller.signal }, call)
    expect(result.polished).toBe(false)
    expect(call).not.toHaveBeenCalled()
  })
})
