import { describe, expect, it } from 'vitest'
import { app } from '../testing/fakes'
import { AppIndex, extractOpenTarget } from './open-app'
import { normalize, numberWordsToDigits, similarity } from './text'

describe('text helpers', () => {
  it('normalizes accents, case and punctuation', () => {
    expect(normalize('  Abre o Açaí, por favor! ')).toBe('abre o acai por favor')
  })
  it('spells numbers', () => {
    expect(numberWordsToDigits('vinte e cinco')).toBe('25')
    expect(numberWordsToDigits('seventy')).toBe('70')
    expect(numberWordsToDigits('cem')).toBe('100')
  })
  it('measures similarity', () => {
    expect(similarity('figma', 'figma')).toBe(1)
    expect(similarity('figma', 'figman')).toBeCloseTo(0.83, 1)
  })
})

describe('extractOpenTarget', () => {
  it.each([
    ['abre o Figma', 'figma', true],
    ['Orbit, abre o aplicativo Spotify por favor', 'spotify', true],
    ['open Visual Studio Code', 'visual studio code', true],
    ['quero abrir o app do Slack', 'slack', true],
    ['could you launch the Terminal', 'terminal', true],
    ['figma', 'figma', false],
  ])('reads %s', (utterance, phrase, verbal) => {
    expect(extractOpenTarget(utterance)).toEqual({ phrase, verbal })
  })

  it.each([
    'abre o figma e cria um frame',
    'abre o chrome para pesquisar receitas',
    'abre o site google.com',
    'abre https://exemplo.com',
    'abre o documento de contrato final do cliente novo',
    'open',
    '',
  ])('refuses %s', (utterance) => {
    expect(extractOpenTarget(utterance)).toBeNull()
  })
})

describe('AppIndex', () => {
  const index = new AppIndex([
    app('Figma', 'com.figma.Desktop'),
    app('Google Chrome', 'com.google.Chrome'),
    app('Google Chrome Canary', 'com.google.Chrome.canary'),
    app('Visual Studio Code', 'com.microsoft.VSCode'),
    app('Spotify', 'com.spotify.client'),
    app('Notes', 'com.apple.Notes'),
    app('Photos', 'com.apple.Photos'),
    app('Photo Booth', 'com.apple.PhotoBooth'),
    app('Adobe Photoshop 2024'),
    app('Adobe Photoshop 2025'),
    app('X'),
  ])

  const name = (m: ReturnType<AppIndex['match']>) => (m.kind === 'match' ? m.app.name : m.kind)

  it('matches exact and case-insensitive names', () => {
    expect(name(index.match('Figma'))).toBe('Figma')
    expect(name(index.match('spotify'))).toBe('Spotify')
  })

  it('tolerates speech-to-text slips', () => {
    expect(name(index.match('figmá'))).toBe('Figma')
    expect(name(index.match('spotifi'))).toBe('Spotify')
    expect(name(index.match('vs code'))).toBe('Visual Studio Code')
    expect(name(index.match('vscode'))).toBe('Visual Studio Code')
    expect(name(index.match('notas'))).toBe('Notes')
  })

  it('prefers the shorter name when the person says part of it', () => {
    expect(name(index.match('chrome'))).toBe('Google Chrome')
  })

  it('refuses ambiguous names and lists the candidates', () => {
    const result = index.match('adobe photoshop')
    expect(result.kind).toBe('ambiguous')
    if (result.kind === 'ambiguous') expect(result.options.map((a) => a.name).sort()).toEqual(['Adobe Photoshop 2024', 'Adobe Photoshop 2025'])
  })

  it('does not match what is not installed or too different', () => {
    expect(index.match('photoshopp elements').kind).toBe('none')
    expect(index.match('whatsapp').kind).toBe('none')
    expect(index.match('fotos de ontem').kind).toBe('none')
  })

  it('needs exact names for very short apps', () => {
    expect(name(index.match('x'))).toBe('X')
    expect(index.match('xs').kind).toBe('none')
  })

  it('exact mode refuses fuzzy matches', () => {
    expect(index.match('figmaa', { exact: true }).kind).toBe('none')
    expect(name(index.match('figma', { exact: true }))).toBe('Figma')
  })
})
