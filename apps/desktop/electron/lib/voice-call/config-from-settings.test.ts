import { describe, expect, it } from 'vitest'
import { VOICE_DEFAULTS, type VoiceSettings } from '@shared/voice'
import { callConfigFromSettings, languageFromSettings } from './config-from-settings'

const voice = (call: Partial<VoiceSettings['call']> = {}, language = 'auto'): VoiceSettings => ({
  ...VOICE_DEFAULTS,
  stt: { ...VOICE_DEFAULTS.stt, language },
  call: { ...VOICE_DEFAULTS.call, ...call },
})

describe('callConfigFromSettings', () => {
  it('maps silenceMs onto the endpointing and keeps the hard limit above it', () => {
    const config = callConfigFromSettings(voice({ silenceMs: 1800 }))
    expect(config.endpointing?.minSilenceMs).toBe(1800)
    expect(config.endpointing?.maxSilenceMs).toBeGreaterThan(1800)
  })

  it('never goes below 500 ms', () => {
    expect(callConfigFromSettings(voice({ silenceMs: 100 })).endpointing?.minSilenceMs).toBe(500)
  })

  it('maps bargeIn onto the interruption', () => {
    expect(callConfigFromSettings(voice({ bargeIn: false })).interruption?.enabled).toBe(false)
    expect(callConfigFromSettings(voice({ bargeIn: true })).interruption?.enabled).toBe(true)
  })

  it('uses the requested language, then the dictation one, and detects when it is auto', () => {
    expect(callConfigFromSettings(voice({}, 'en'), 'pt').language).toBe('pt')
    expect(callConfigFromSettings(voice({}, 'en')).language).toBe('en')
    expect(languageFromSettings({ language: 'auto' })).toBeUndefined()
  })
})
