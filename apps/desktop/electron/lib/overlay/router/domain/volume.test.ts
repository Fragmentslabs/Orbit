import { describe, expect, it } from 'vitest'
import { parseVolumeCommand } from './volume'

describe('parseVolumeCommand', () => {
  it.each([
    ['abaixa o volume', { action: 'change', delta: -10 }],
    ['aumenta o volume', { action: 'change', delta: 10 }],
    ['volume up', { action: 'change', delta: 10 }],
    ['turn the volume down', { action: 'change', delta: -10 }],
    ['sobe o som', { action: 'change', delta: 10 }],
    ['coloca o volume em 40', { action: 'set', level: 40 }],
    ['volume 40%', { action: 'set', level: 40 }],
    ['set volume to fifty', { action: 'set', level: 50 }],
    ['põe o volume em oitenta e cinco por cento', { action: 'set', level: 85 }],
    ['aumenta o volume para 70', { action: 'set', level: 70 }],
    ['aumenta o volume em 20', { action: 'change', delta: 20 }],
    ['diminui o volume em 15%', { action: 'change', delta: -15 }],
    ['volume no máximo', { action: 'set', level: 100 }],
    ['muta o som', { action: 'mute' }],
    ['mute', { action: 'mute' }],
    ['tira o som', { action: 'mute' }],
    ['Orbit, por favor, abaixa o volume', { action: 'change', delta: -10 }],
  ])('reads %s', (utterance, expected) => {
    expect(parseVolumeCommand(utterance)).toEqual(expected)
  })

  it.each([
    'abre o figma',
    'qual o volume de um cubo de 3 cm',
    'volume 140',
    'aumenta o volume 20',
    'aumenta e abaixa o volume',
    'abaixa o volume e abre o figma',
    'desmuta o som',
    'unmute',
    'volume de vendas em 40',
    'coloca o volume em 20 ou 30',
    '',
  ])('refuses %s', (utterance) => {
    expect(parseVolumeCommand(utterance)).toBeNull()
  })
})
