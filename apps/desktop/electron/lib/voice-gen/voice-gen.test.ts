import type { SpeechModelSpec } from '@shared/voice-gen'
import { describe, expect, it } from 'vitest'
import { BUILTIN_SPEECH_MODELS, OMNIVOICE_TAGS } from './catalog/builtin-models'
import { specProblems } from './domain/model-rules'
import { MAX_TEXT_CHARS, resolveSynthesis, stripUnsupportedTags } from './domain/synthesis'
import { cleanVoiceName, isDefaultVoice, requireVoiceName } from './domain/voice-name'
import { encodeWav, parseWav, tone } from './domain/wav'

const [audio8, omni] = BUILTIN_SPEECH_MODELS

describe('built-in speech catalog', () => {
  it('follows every rule (pinned commits, sizes, hashes, licence)', () => {
    for (const spec of BUILTIN_SPEECH_MODELS) expect(specProblems(spec)).toEqual([])
  })

  it('flags OmniVoice as non-commercial and Audio8 as commercial-safe', () => {
    expect(omni.license.commercialUse).toBe(false)
    expect(omni.license.url).toBeTruthy()
    expect(audio8.license.commercialUse).toBe(true)
  })

  it('declares what each model can do', () => {
    expect(audio8.speech).toMatchObject({ clone: true, voiceDesign: false, nonVerbalTags: [] })
    expect(omni.speech).toMatchObject({ clone: true, voiceDesign: true })
    expect(omni.speech.nonVerbalTags).toEqual(OMNIVOICE_TAGS)
  })

  it('never claims a language was verified by ear before someone listened', () => {
    for (const spec of BUILTIN_SPEECH_MODELS) expect(spec.speech.verifiedLanguages).toEqual([])
  })

  it('reports readable problems for a bad declaration', () => {
    const bad = { ...audio8, id: 'Bad Id', files: [{ ...audio8.files[0], url: 'https://huggingface.co/x/y/resolve/main/f.gguf' }], license: { name: 'x', commercialUse: false as const } }
    const problems = specProblems(bad as SpeechModelSpec)
    expect(problems.join('\n')).toMatch(/id must match/)
    expect(problems.join('\n')).toMatch(/not a commit-pinned/)
    expect(problems.join('\n')).toMatch(/non-commercial licence must link/)
  })
})

describe('voice names', () => {
  it('keeps letters, digits and _ . - and refuses the reserved name', () => {
    expect(cleanVoiceName('  Ana Maria! ')).toBe('Ana_Maria')
    expect(cleanVoiceName('../etc/passwd')).toBe('etc_passwd')
    expect(() => requireVoiceName('default')).toThrow(/own voice/)
    expect(() => requireVoiceName('???')).toThrow(/needs a name/)
    expect(isDefaultVoice(undefined)).toBe(true)
    expect(isDefaultVoice(' Default ')).toBe(true)
    expect(isDefaultVoice('Ana')).toBe(false)
  })
})

describe('wav', () => {
  it('round-trips a tone and reads its length', () => {
    const wav = encodeWav(tone(1500, 24000), 24000)
    expect(parseWav(wav)).toMatchObject({ sampleRate: 24000, channels: 1, bitsPerSample: 16, durationMs: 1500 })
  })

  it('rejects what is not a WAV, and trusts the bytes when a streamed header lies', () => {
    expect(parseWav(new Uint8Array(100))).toBeNull()
    const wav = encodeWav(tone(1000, 24000), 24000)
    new DataView(wav.buffer).setUint32(40, 0xffffffff, true)
    expect(parseWav(wav)?.durationMs).toBe(1000)
  })
})

describe('resolveSynthesis', () => {
  it('fills the model defaults and keeps the seed it was given', () => {
    const r = resolveSynthesis(audio8, { text: '  Hello   world ', seed: 9 })
    expect(r).toMatchObject({ text: 'Hello world', voice: 'default', seed: 9, temperature: 0.8, topP: 0.8, topK: 30, maxNewTokens: 1024 })
  })

  it('draws a seed when none is given', () => {
    expect(resolveSynthesis(audio8, { text: 'a' }, () => 0.5).seed).toBe(2 ** 30)
  })

  it('refuses out-of-range sampling values and an empty or huge text', () => {
    expect(() => resolveSynthesis(audio8, { text: 'a', temperature: 3 })).toThrow(/temperature/)
    expect(() => resolveSynthesis(audio8, { text: '   ' })).toThrow(/empty/)
    expect(() => resolveSynthesis(audio8, { text: 'x'.repeat(MAX_TEXT_CHARS + 1) })).toThrow(/at most/)
  })

  it('strips tags a model does not know and keeps the ones it declares', () => {
    expect(stripUnsupportedTags('Hi [laughter] there', [])).toBe('Hi  there')
    expect(resolveSynthesis(audio8, { text: 'Hi [laughter] there' }).text).toBe('Hi there')
    expect(resolveSynthesis(omni, { text: 'Hi [laughter] there [nonsense]' }).text).toBe('Hi [laughter] there')
  })

  it('offers voice design only to models that have it, and not together with a cloned voice', () => {
    expect(() => resolveSynthesis(audio8, { text: 'a', instruct: 'low voice' })).toThrow(/does not design voices/)
    expect(resolveSynthesis(omni, { text: 'a', instruct: 'female, low pitch' }).instruct).toBe('female, low pitch')
    expect(() => resolveSynthesis(omni, { text: 'a', instruct: 'x', voice: 'Ana' })).toThrow(/not both/)
  })

  it('ignores sampling knobs the model does not have (OmniVoice) instead of failing', () => {
    const r = resolveSynthesis(omni, { text: 'a', temperature: 0.5 })
    expect(r.temperature).toBeUndefined()
  })

  it('refuses a cloned voice on a model that cannot clone', () => {
    const noClone = { ...audio8, speech: { ...audio8.speech, clone: false } }
    expect(() => resolveSynthesis(noClone, { text: 'a', voice: 'Ana' })).toThrow(/cannot speak with a cloned voice/)
  })
})
