import { describe, expect, it } from 'vitest'
import { parseMediaCommand } from './media'

describe('parseMediaCommand', () => {
  it.each([
    ['pausa a música', 'pause'],
    ['pause the music', 'pause'],
    ['pausa', 'pause'],
    ['para a música', 'pause'],
    ['toca a música', 'play'],
    ['play', 'play'],
    ['continua a música', 'play'],
    ['resume', 'play'],
    ['próxima música', 'next'],
    ['next song', 'next'],
    ['toca a próxima', 'next'],
    ['pula a música', 'next'],
    ['skip', 'next'],
    ['música anterior', 'previous'],
    ['volta a música anterior', 'previous'],
    ['previous track', 'previous'],
    ['Orbit, pausa a música por favor', 'pause'],
  ])('reads %s as %s', (text, action) => {
    expect(parseMediaCommand(text)).toEqual({ action })
  })

  it.each([
    'toca uma música do Queen',
    'toca Bohemian Rhapsody',
    'pausa e abre o figma',
    'pausa e vai para a próxima',
    'volta a música',
    'volta',
    'quero ouvir música',
    'qual é a música que está tocando agora na rádio',
    'play the next 3 songs',
    'abre o spotify',
    '',
  ])('leaves %s to the chat', (text) => {
    expect(parseMediaCommand(text)).toBeNull()
  })
})
