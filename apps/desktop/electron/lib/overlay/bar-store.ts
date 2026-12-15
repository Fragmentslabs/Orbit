import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { BarAnchor } from './geometry'

/**
 * Remembers where the person dragged the bar. A tiny JSON file of its own (not the app
 * settings): the renderer syncs the whole settings object back, and a position written
 * from here would race with it.
 */
export function readBarAnchor(file: string): BarAnchor | null {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<BarAnchor>
    return typeof raw.x === 'number' && typeof raw.bottom === 'number' ? { x: raw.x, bottom: raw.bottom } : null
  } catch {
    return null
  }
}

export function writeBarAnchor(file: string, anchor: BarAnchor | null): void {
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(anchor), 'utf8')
  } catch (err) {
    console.error('[overlay] could not save the bar position:', err)
  }
}
