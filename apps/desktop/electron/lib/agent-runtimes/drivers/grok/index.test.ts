import { describe, expect, it } from 'vitest'
import { grokAuthFrom, parseGrokSignIn } from './index'

// What `grok login` 1.0.92 prints, colors included.
const REAL = '\nTo sign in, open this URL in your browser:\n\n  https://accounts.x.ai/oauth2/device?user_code=YMMF-NYJ3\n\nConfirm this code in your browser:\n\n  YMMF-NYJ3\n\n\u001b[90mOnly continue with a code you requested. Don\'t share it with anyone.\u001b[0m\n\nWaiting for authorization...\n'

describe('parseGrokSignIn', () => {
  it('reads the page and the code, and has Orbit open the page', () => {
    expect(parseGrokSignIn(REAL)).toEqual({ url: 'https://accounts.x.ai/oauth2/device?user_code=YMMF-NYJ3', code: 'YMMF-NYJ3', openUrl: true })
  })

  it('gives the page alone while the code has not come yet, and nothing for other text', () => {
    expect(parseGrokSignIn('  https://accounts.x.ai/oauth2/device?user_code=AAAA-BBBB\n')).toMatchObject({ url: expect.stringContaining('x.ai') })
    expect(parseGrokSignIn('Starting...')).toBeNull()
  })

  it('takes only a page of x.ai', () => {
    expect(parseGrokSignIn('open https://evil.example.com/oauth2/device\n')).toBeNull()
  })
})

describe('grokAuthFrom', () => {
  it('is signed in when whoami exits with 0', () => {
    expect(grokAuthFrom({ code: 0, text: 'desknik' })).toEqual({ kind: 'signed-in', method: 'grok.com' })
  })

  it('stays signed in at the limit of the free plan, which whoami reports with exit 1', async () => {
    const text = 'Error: You\u2019ve reached your free Grok Build usage limit for now.'
    expect(grokAuthFrom({ code: 1, text })).toEqual({ kind: 'signed-in', method: 'grok.com' })
  })

  it('is signed out for any other failure', () => {
    expect(grokAuthFrom({ code: 1, text: 'Not logged in' })).toEqual({ kind: 'signed-out' })
  })
})
