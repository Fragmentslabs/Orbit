import { describe, expect, it } from 'vitest'
import { normalizeOverlaySettings, OVERLAY_DEFAULTS } from '@shared/overlay'

describe('overlay quick settings', () => {
  it('defaults to math and chips on', () => {
    expect(OVERLAY_DEFAULTS.quick).toEqual({ math: true, chips: true })
    expect(normalizeOverlaySettings({}).quick).toEqual({ math: true, chips: true })
  })

  it('keeps explicit values and drops junk', () => {
    expect(normalizeOverlaySettings({ quick: { math: false, chips: 'x' } }).quick).toEqual({ math: false, chips: true })
  })
})
