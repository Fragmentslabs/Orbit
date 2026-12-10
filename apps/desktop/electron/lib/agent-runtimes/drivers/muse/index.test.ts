import { describe, expect, it } from 'vitest'
import { museAuthFrom, parseMuseSignIn } from './index'

// What `muse login` 1.4.28 prints.
const REAL = 'Open this page to sign in:\n  https://auth.meta.com/oauth/device/?code=JQMQ-CQZX\nconfirm this code matches:\n  JQMQ-CQZX\n\nWaiting for approval…\n'

describe('parseMuseSignIn', () => {
  it('reads the page and the code, and has Orbit open the page', () => {
    expect(parseMuseSignIn(REAL)).toEqual({ url: 'https://auth.meta.com/oauth/device/?code=JQMQ-CQZX', code: 'JQMQ-CQZX', openUrl: true })
  })

  it('gives the page alone while the code has not come yet, and nothing for other text', () => {
    expect(parseMuseSignIn('  https://auth.meta.com/oauth/device/?code=AAAA-BBBB\n')).toMatchObject({ url: expect.stringContaining('meta.com') })
    expect(parseMuseSignIn('Starting...')).toBeNull()
  })

  it('takes only a page of Meta', () => {
    expect(parseMuseSignIn('open https://evil.example.com/oauth/device\n')).toBeNull()
  })
})

describe('museAuthFrom', () => {
  it('is signed in when usage exits with 0', () => {
    expect(museAuthFrom({ code: 0, text: '{}' })).toEqual({ kind: 'signed-in', method: 'meta' })
  })

  it('is signed out when usage says nobody is logged in', () => {
    expect(museAuthFrom({ code: 1, text: 'muse usage: not logged in: run `muse login` first' })).toEqual({ kind: 'signed-out' })
  })

  it('does not call a failure of the network "signed out"', () => {
    expect(museAuthFrom({ code: 1, text: 'request failed: timed out' })).toMatchObject({ kind: 'unknown' })
  })
})
