import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readBarAnchor, writeBarAnchor } from './bar-store'

describe('bar-store', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbit-bar-'))

  it('round-trips the anchor and survives a missing or corrupt file', () => {
    const file = join(dir, 'nested', 'bar.json')
    expect(readBarAnchor(file)).toBeNull()
    writeBarAnchor(file, { x: 12, bottom: 340 })
    expect(readBarAnchor(file)).toEqual({ x: 12, bottom: 340 })
    writeFileSync(file, '{oops')
    expect(readBarAnchor(file)).toBeNull()
    writeBarAnchor(file, null)
    expect(readBarAnchor(file)).toBeNull()
  })
})
