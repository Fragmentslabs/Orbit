import { describe, expect, it } from 'vitest'
import { KNOWN_SITES } from './known-sites'
import { parseOpenUrl, validateWebUrl } from './open-url'

describe('validateWebUrl', () => {
  it.each([
    ['https://github.com/orbit', 'https://github.com/orbit'],
    ['http://example.org/a?b=1#c', 'http://example.org/a?b=1#c'],
    ['github.com', 'https://github.com/'],
    ['www.example.com.br/pagina', 'https://www.example.com.br/pagina'],
    ['https://example.com:443/x', 'https://example.com/x'],
  ])('accepts %s', (input, href) => expect(validateWebUrl(input)).toBe(href))

  it.each([
    'javascript:alert(1)',
    'file:///etc/passwd',
    'data:text/html,<b>x</b>',
    'ftp://example.com/x',
    'vscode://open',
    'https://user:pass@example.com/',
    'https://localhost/admin',
    'http://127.0.0.1:8080/',
    'http://192.168.0.1/',
    'https://[::1]/',
    'https://example.com:8443/',
    'https://intranet/',
    'https://printer.local/',
    'https://xn--pple-43d.com/',
    'https://exa mple.com/',
    'https://example.com/<script>',
    'https://example.com/' + 'a'.repeat(250),
    '',
  ])('refuses %j', (input) => expect(validateWebUrl(input)).toBeNull())
})

describe('parseOpenUrl', () => {
  it.each([
    ['abre o youtube', 'https://www.youtube.com/', 'youtube'],
    ['open GitHub', 'https://github.com/', 'github'],
    ['abre o gmail', 'https://mail.google.com/', 'gmail'],
    ['vai para o site do reddit', 'https://www.reddit.com/', 'reddit'],
    ['go to Stack Overflow please', 'https://stackoverflow.com/', 'stack overflow'],
    ['abre o google maps', 'https://maps.google.com/', 'google maps'],
  ])('resolves the known site in %s', (text, url, site) => {
    expect(parseOpenUrl(text)).toMatchObject({ url, site, verbal: true })
  })

  it('reads an address as the only content of the sentence', () => {
    expect(parseOpenUrl('abre https://github.com/orbit-app')).toMatchObject({ url: 'https://github.com/orbit-app', site: null, host: 'github.com', verbal: true })
    expect(parseOpenUrl('open example.org.')).toMatchObject({ url: 'https://example.org/', verbal: true })
    expect(parseOpenUrl('https://www.wikipedia.org')).toMatchObject({ host: 'wikipedia.org', verbal: false })
  })

  it('has no verb for a bare site name, which the rules do not trust', () => {
    expect(parseOpenUrl('youtube')).toMatchObject({ site: 'youtube', verbal: false })
  })

  it.each([
    'abre o spotify',
    'abre o site da minha empresa',
    'abre o youtube e toca uma música',
    'abre github.com e me explica o que é',
    'abre github.com e gitlab.com',
    'abre javascript:alert(1)',
    'abre file:///etc/passwd',
    'abre http://localhost:3000',
    'abre https://user:pw@example.com',
    'quero comprar na amazon',
    'o youtube é bom?',
    'abre o a b c d',
    '',
  ])('leaves %j to the chat', (text) => {
    expect(parseOpenUrl(text)).toBeNull()
  })

  it('only ever yields https URLs for the known sites', () => {
    for (const url of Object.values(KNOWN_SITES)) expect(validateWebUrl(url)).toBe(url)
  })
})
