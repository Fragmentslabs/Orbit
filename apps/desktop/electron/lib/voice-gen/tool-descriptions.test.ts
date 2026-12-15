import { describe, expect, it } from 'vitest'
import { BUILTIN_SPEECH_MODELS } from './catalog/builtin-models'
import { listVoicesDescription, speakDescription } from './tool-descriptions'
import { getSpeechToolState, setSpeechToolState, speechToolsAvailable } from './tool-state'

const [audio8, omni] = BUILTIN_SPEECH_MODELS

describe('speak description', () => {
  it('tells a model without tags to write plain text and never lists tags', () => {
    const text = speakDescription(audio8, [])
    expect(text).toMatch(/NO emotion or style tags/)
    expect(text).not.toMatch(/\[laughter\]/)
    expect(text).not.toMatch(/instruct/)
  })

  it('lists only the active model\'s tags and offers voice design when it has it', () => {
    const text = speakDescription(omni, [])
    expect(text).toContain('[laughter]')
    expect(text).toContain('[dissatisfaction-hnn]')
    expect(text).toMatch(/`instruct`/)
    expect(text).not.toMatch(/NO emotion/)
  })

  it('names the registered voices and forbids cloning', () => {
    const text = speakDescription(audio8, ['Ana', 'Beto'])
    expect(text).toContain('Ana, Beto')
    expect(text).toMatch(/can NOT create or clone/)
    expect(speakDescription(audio8, [])).toMatch(/has not registered any cloned voice/)
  })

  it('warns about languages nobody listened to', () => {
    expect(speakDescription(audio8, [])).toMatch(/not checked by listening for:.*pt/)
    expect(speakDescription({ ...audio8, speech: { ...audio8.speech, verifiedLanguages: ['pt'] } }, [])).not.toMatch(/checked by listening for:.*\bpt\b/)
  })

  it('mentions the wide language range of OmniVoice without a list', () => {
    expect(speakDescription(omni, [])).toMatch(/hundreds/)
  })

  it('describes list_voices as read-only for the agent', () => {
    expect(listVoicesDescription()).toMatch(/Cloning is not available to you/)
  })
})

describe('speech tool state', () => {
  it('offers the tools only when the section is on and a model is installed', () => {
    setSpeechToolState({ activated: false, model: audio8, voices: [] })
    expect(speechToolsAvailable()).toBe(false)
    setSpeechToolState({ activated: true, model: null, voices: [] })
    expect(speechToolsAvailable()).toBe(false)
    setSpeechToolState({ activated: true, model: audio8, voices: ['Ana'] })
    expect(speechToolsAvailable()).toBe(true)
    expect(getSpeechToolState().voices).toEqual(['Ana'])
    setSpeechToolState({ activated: false, model: null, voices: [] })
  })
})
