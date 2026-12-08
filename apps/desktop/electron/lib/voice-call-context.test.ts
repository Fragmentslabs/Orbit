import { describe, expect, it } from 'vitest'
import { voiceCallContextLine } from './voice-call-context'

describe('voiceCallContextLine', () => {
  it('is empty when nothing is known', () => {
    expect(voiceCallContextLine({})).toBe('')
    expect(voiceCallContextLine({ userName: '  ', directory: null })).toBe('')
  })

  it('lists the user name and the project folder (Windows and POSIX paths)', () => {
    expect(voiceCallContextLine({ userName: 'Rafael', directory: 'C:\\Users\\x\\Projects\\Orbit\\' })).toContain('Rafael, Orbit')
    expect(voiceCallContextLine({ directory: '/home/x/projects/orbit-app' })).toContain('orbit-app')
  })

  it('de-duplicates case-insensitively and caps the list', () => {
    const line = voiceCallContextLine({
      userName: 'Orbit',
      directory: '/p/orbit',
      extraTerms: Array.from({ length: 20 }, (_, i) => `file${i}`),
    })
    expect(line.match(/Orbit|orbit/g)).toHaveLength(1)
    expect(line.split(': ')[1].split(',').length).toBeLessThanOrEqual(8)
  })

  it('drops absurdly long terms', () => {
    expect(voiceCallContextLine({ extraTerms: ['x'.repeat(200)] })).toBe('')
  })
})
