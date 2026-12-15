import { describe, expect, it } from 'vitest'
import { normalizeOverlaySettings, OVERLAY_DEFAULTS } from '@shared/overlay'

describe('overlay quick settings', () => {
  it('defaults to math and chips on', () => {
    expect(OVERLAY_DEFAULTS.quick).toEqual({ math: true, chips: true })
    expect(normalizeOverlaySettings({}).quick).toEqual({ math: true, chips: true })
  })

  it('keeps the collapsed bar opt-in', () => {
    expect(OVERLAY_DEFAULTS.collapsible).toBe(false)
    expect(normalizeOverlaySettings({ collapsible: true }).collapsible).toBe(true)
    expect(normalizeOverlaySettings({ collapsible: 'yes' }).collapsible).toBe(false)
  })

  it('keeps explicit values and drops junk', () => {
    expect(normalizeOverlaySettings({ quick: { math: false, chips: 'x' } }).quick).toEqual({ math: false, chips: true })
  })
})
