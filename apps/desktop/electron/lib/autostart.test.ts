import { describe, expect, it } from 'vitest'
import { entryLaunches } from './autostart'

describe('entryLaunches', () => {
  const dev = '/home/u/Orbit/node_modules/electron/dist/electron'
  const entry = (exec: string) => `[Desktop Entry]\nType=Application\nExec=${exec}\n`

  it('recognizes an entry that launches this dev binary', () => {
    expect(entryLaunches(entry(`"${dev}" "/home/u/Orbit/apps/desktop"`), dev)).toBe(true)
  })

  it('leaves the packaged app entry alone', () => {
    expect(entryLaunches(entry('"/opt/Orbit/orbit"'), dev)).toBe(false)
  })

  it('ignores the binary path appearing outside Exec', () => {
    expect(entryLaunches(`[Desktop Entry]\nComment=${dev}\nExec=/opt/Orbit/orbit\n`, dev)).toBe(false)
  })
})
